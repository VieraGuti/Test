import http from 'node:http';
import crypto from 'node:crypto';
import { URL } from 'node:url';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, PermissionFlagsBits, MessageFlags } from 'discord.js';
import { config } from './config.js';
import { cinemaConfig, cinemaLive, cinemaHistory, refreshCinema, normalizeKinetikePurchaseUrl, posterAttachment } from './cinema.js';
import { resolveTrailer } from './trailers.js';
import { getStore, mutate } from './store.js';
import { formatDateTime, money, normalizeText, truncate } from './utils.js';
import { NAMES } from './setup.js';
import { nextTicketNumber, ticketLabel, writeTranscript, archiveTranscriptRecord, createTranscriptShare, transcriptShareUrl, readTranscriptShare, setTranscriptPublicOrigin } from './transcripts.js';
import { parseWhatsAppDateQuery, parseWhatsAppTimeQuery, minutesInPartOfDay, isContextualFollowup, parsePeopleQuote, parseBirthdayChildren, movieInfoQuestion, sessionOrderQuestion, parseRequestedMinutes, parseAges, ticketDayPricingRule, weekdayNameForDateKey, ordinalChoice, parseGroupCounts, normalizeCasualQuery } from './whatsapp-intelligence.js';
import { analyzeCustomerTone, buildTurnDecision, mergeStructuredMemory, buildHandoffCase, goalFromIntent, gapClusterSignature, extractCaseFacts } from './brain.js';
import { validateCinemaResponse } from './response-guard.js';
import { BIRTHDAY_POLICY, birthdayPackNumber, birthdayQuestionKind, birthdayQuestionKinds, isBirthdayFollowup, birthdayOverviewText, birthdayPackOptionsText, birthdayPolicyAnswer, outsideCakeAnswer, mergeBirthdayPlan, birthdayPlanPrompt, birthdayQuoteForPlan, birthdayReplyKind, birthdayPlanReady, birthdayHandoffSummary, isBirthdayKidFriendly, rankBirthdayMovieEntries, evaluateBirthdayWatch, birthdayWatchKey } from './birthday.js';
import { extractReleaseTitle, looksLikeReleaseQuestion, looksLikeBareMovieTitle } from './movie-release.js';
import { analyzeConversationTurn, resolveReleaseConversation, resolveSelectedReleaseCandidate, detectMovieKnowledgeQuestions, resolveMovieKnowledge, resolveSelectedMovieKnowledgeCandidate } from './assistant/index.js';
import { askZentralAi } from './assistant/llm.js';
import { detectAllergy, allergyAnswer, lostPropertyAnswer, complaintAnswer, babyAnswer, reserveWithoutPayingAnswer, giftCardAnswer, barClosingAnswer, adultBirthdayAnswer, emojiBirthdayAnswer, insultPriceAnswer, closingThanksAnswer, genreCorrection, exitTimeQuestion, exitTimeAnswer, friendsGroupAnswer, familiaNumerosaNote, soldOutAdvice } from './qa-round2.js';
export { detectAllergy, allergyAnswer, parseLostProperty, lostPropertyAnswer, complaintAnswer, babyAnswer, reserveWithoutPayingAnswer, giftCardAnswer, barClosingAnswer, adultBirthdayAnswer, emojiBirthdayAnswer, insultPriceAnswer, closingThanksAnswer, genreCorrection, exitTimeQuestion, exitTimeAnswer, friendsGroupAnswer, familiaNumerosaNote } from './qa-round2.js';
export { parseAges, parsePartyRequest } from './whatsapp-intelligence.js';
import { laughterAnswer, botInsultAnswer, domainFollowupAnswer, shortFollowupKind, unconfirmedPolicyAnswer, singleLetterAnswer, safeRefusalAnswer } from './conversational.js';
import { mergeKnowledgeGap, sanitizeGapText } from './gaps.js';
export { laughterAnswer, botInsultAnswer, domainFollowupAnswer, shortFollowupKind, unconfirmedPolicyAnswer, singleLetterAnswer, safeRefusalAnswer } from './conversational.js';
export { sanitizeGapText, mergeKnowledgeGap, formatKnowledgeGaps } from './gaps.js';

let server = null;
let starting = null;
let discordClient = null;

// Reserva atómica en memoria para evitar procesar dos veces el mismo webhook
// si Meta reintenta mientras el primer request todavía está guardándose en disco.
const liveProcessedMessageIds = new Set();
// v2.28: límites amplios. Con 500 ids persistidos, una noche de QA
// intensa (cientos de mensajes) expulsaba wamids antiguos y una
// re-entrega tardía de Meta tras cambiar el webhook/túnel se procesaba
// como mensaje nuevo: saludos/cartelera "espontáneos" horas después.
export const MAX_PERSISTED_PROCESSED_IDS = 5000;
export const MAX_LIVE_PROCESSED_IDS = 10000;

const STOPWORDS = new Set(['la','el','los','las','de','del','una','un','y','en','a','que','me','para','por','al','ver','quiero','peli','pelicula','pelis','cine']);

function waBase() {
  return `https://graph.facebook.com/${encodeURIComponent(config.whatsappApiVersion)}/${encodeURIComponent(config.whatsappPhoneNumberId)}/messages`;
}

function waMediaBase() {
  return `https://graph.facebook.com/${encodeURIComponent(config.whatsappApiVersion)}/${encodeURIComponent(config.whatsappPhoneNumberId)}/media`;
}

function isConfigured() {
  return Boolean(config.whatsappEnabled && config.whatsappAccessToken && config.whatsappPhoneNumberId && config.whatsappVerifyToken && config.whatsappAppSecret);
}

function conversationContext(to) {
  return getStore().whatsapp?.contacts?.[to]?.conversation || {};
}

async function updateConversationContext(to, patch = {}) {
  await mutate(state => {
    state.whatsapp ||= { processedMessageIds: [], contacts: {}, followers: {} };
    state.whatsapp.contacts ||= {};
    state.whatsapp.contacts[to] ||= {};
    const current = state.whatsapp.contacts[to].conversation || {};
    state.whatsapp.contacts[to].conversation = { ...current, ...patch, updatedAt: new Date().toISOString() };
  });
}

async function clearConversationContext(to) {
  const ctx = conversationContext(to);
  await updateConversationContext(to, { lastMovieKey: null, dateKeys: [], dateLabel: '', requestedMinutes: null, timeMode: null, partOfDay: null, lastTopic: 'home', pendingQuote: null, pendingVisitPlan: null, birthdayPlan: null, pendingChoice: null, releaseQueryTitle: '', knowledgeMovie: null, lastMovieOptions: [], lastSessionOptions: [], memory: { ...(ctx.memory || {}), goal: null, lastIntent: 'home', movieKey: null, dateKeys: [], dateLabel: '', requestedMinutes: null, timeMode: null, party: null, confidence: 1, updatedAt: new Date().toISOString() } });
}

async function recordDecisionAnalytics(to, intent, decision) {
  await mutate(state => {
    state.whatsapp ||= { processedMessageIds: [], contacts: {}, followers: {} };
    state.whatsapp.analytics ||= { totalTurns:0, intents:{}, lowConfidence:0, urgent:0, upset:0, handoffs:0, startedAt:new Date().toISOString() };
    const a=state.whatsapp.analytics;
    a.totalTurns=Number(a.totalTurns||0)+1;
    a.intents ||= {};
    a.intents[intent||'unknown']=Number(a.intents[intent||'unknown']||0)+1;
    if((decision?.confidence ?? 1)<0.45)a.lowConfidence=Number(a.lowConfidence||0)+1;
    if(decision?.urgency==='high')a.urgent=Number(a.urgent||0)+1;
    if(decision?.sentiment==='upset')a.upset=Number(a.upset||0)+1;
    a.lastTurnAt=new Date().toISOString();
    a.lastContact=String(to||'').slice(-4);
  });
}

// v2.31: texto saneado (sin teléfonos/emails/localizadores) y agrupado
// por frecuencia para !gaps. Ver src/gaps.js.
async function recordKnowledgeGap(rawText, kind = 'unknown') {
  if(!sanitizeGapText(rawText))return;
  await mutate(state=>{
    state.whatsapp ||= { processedMessageIds: [], contacts: {}, followers: {} };
    state.whatsapp.knowledgeGaps = mergeKnowledgeGap(state.whatsapp.knowledgeGaps, rawText, kind);
  });
}

function safeLogError(prefix, error) {
  console.error(prefix, error?.message || error);
}

// Diagnóstico sin datos personales: solo últimos 4 dígitos, tipo y códigos
// de Meta. Sin estos logs, un webhook que llega pero no se responde (firma
// rechazada, destinatario no permitido en el número de prueba, entrega
// fallida) era invisible en consola y se depuraba a ciegas.
export function maskPhone(value) {
  const digits = String(value || '').replace(/\D/g, '');
  return digits ? `…${digits.slice(-4)}` : '…????';
}

export function summarizeWebhookStatuses(payload) {
  const out = [];
  for (const entry of payload?.entry || []) {
    for (const change of entry?.changes || []) {
      for (const status of change?.value?.statuses || []) {
        const errors = (status?.errors || []).map(e => ({
          code: e?.code ?? null,
          title: String(e?.title || e?.message || '').slice(0, 160)
        }));
        out.push({
          status: String(status?.status || 'unknown'),
          to: maskPhone(status?.recipient_id),
          errors
        });
      }
    }
  }
  return out;
}

/** Quita párrafos repetidos dentro de una misma respuesta (QA 2026-12-13). */
export function dedupeParagraphs(text) {
  const seen=new Set(); const out=[];
  for(const para of String(text??'').split(/\n{2,}/)) {
    const key=normalizeText(para).replace(/[^a-z0-9 ]/g,' ').replace(/\s+/g,' ').trim();
    if(key && seen.has(key)) continue;
    if(key) seen.add(key);
    out.push(para);
  }
  return out.join('\n\n');
}

/** Comandos que salen de cualquier flujo activo y vuelven al menú. */
export function isFlowExitCommand(rawText='') {
  const t=normalizeCasualQuery(rawText).replace(/[!?.,;:]+$/g,'').trim();
  return /^(?:menu|menú|cancelar|cancela|salir|empezar de nuevo|empezar otra vez|otra cosa|cambiar de tema|cambio de tema|olvida(?:lo)?|olvida el cumpleanos|olvida el cumpleaños|deja el cumpleanos|dejalo|déjalo|no quiero cumpleanos|no quiero el cumpleanos|ya no quiero cumpleanos)$/.test(t)
    || /\b(?:olvida|deja|dejad|cancela|cancelar)\b.{0,20}\bcumple/.test(t)
    || /\bcambiar de tema\b/.test(t);
}

/** Inglés claro: al menos dos marcadores o una frase típica completa. */
export function looksEnglish(rawText='') {
  const t=normalizeText(rawText);
  if(/\b(?:do you have|how much|what time|last showing|in english|with subtitles|tickets for|movies in english)\b/.test(t)) return true;
  const hits=(t.match(/\b(?:hi|hello|please|thanks|thank you|movie|movies|tickets?|showing|showtimes?|subtitles?|english|tonight|today|tomorrow|adults?|children|price|cost|where|when|what|how|have|with|for)\b/g)||[]).length;
  const spanish=/\b(?:hola|gracias|pelicula|peliculas|entradas?|quiero|cuanto|donde|cuando|tienen|teneis|hay)\b/.test(t);
  return hits>=3 && !spanish;
}

/**
 * Cambio de tema fuerte: una intención clara ajena al cumpleaños activo.
 * Sin esto, el flujo cumpleaños secuestraba la conversación entre personas.
 */
export function isStrongTopicChange(rawText='', intent='unknown') {
  const t=normalizeCasualQuery(rawText);
  if(/\bcumple/.test(t)) return false;
  if(['groups','purchase_issue','refund','accessibility','complaint','lost_property','human','language','location','parking','hours','payment_methods','outside_food','seat_layout'].includes(intent)) return true;
  if(/\b(?:colegio|alumnos|profesora|profesor|instituto|silla de ruedas|piscina|perro|localizador|se me cobro|me cobraron|donde estais|parking|aparcamiento|ultima sesion|esta abierto|taquilla)\b/.test(t)) return true;
  if(looksEnglish(rawText)) return true;
  if(intent==='recommendation' && /\b(?:pareja|nada de miedo|algo mas corto|esta noche|para reir)\b/.test(t)) return true;
  return false;
}

function guardedResponseText(text) {
  const raw = dedupeParagraphs(String(text ?? ''));
  const check = validateCinemaResponse(raw, cinemaConfig());
  if (check.ok) return raw;
  console.warn('[WHATSAPP RESPONSE GUARD]', check.violations, truncate(raw, 300));
  return 'Ese dato no lo tengo confirmado. Prefiero no darle una respuesta incorrecta; si quiere, lo revisa el personal.';
}

function historyTextFromOutboundBody(body = {}) {
  if (!body?.to || !body?.type) return '';
  if (body.type === 'text') return String(body.text?.body || '').trim();
  if (body.type === 'interactive') {
    const header = String(body.interactive?.header?.text || '').trim();
    const text = String(body.interactive?.body?.text || '').trim();
    return [header, text].filter(Boolean).join(' — ');
  }
  if (body.type === 'image') return String(body.image?.caption || '[Imagen]').trim();
  if (body.type === 'document') return String(body.document?.caption || '[Documento]').trim();
  return '';
}

async function appendDailyChatHistory(to, entry = {}) {
  const text = String(entry.text || '').replace(/\r/g, '').trim();
  if (!to || !text) return;
  const at = entry.at || new Date().toISOString();
  await mutate(state => {
    state.whatsapp ||= { processedMessageIds: [], contacts: {}, followers: {} };
    state.whatsapp.contacts ||= {};
    state.whatsapp.contacts[to] ||= {};
    const contact = state.whatsapp.contacts[to];
    contact.dailyChatHistory ||= [];
    contact.dailyChatHistory.push({
      role: entry.role || 'system',
      authorName: entry.authorName || '',
      authorId: entry.authorId || '',
      text,
      at,
      messageId: entry.messageId || ''
    });
    // Conservamos margen suficiente para un día con bastante actividad, pero evitamos
    // que state.json crezca sin límite.
    if (contact.dailyChatHistory.length > 800) {
      contact.dailyChatHistory = contact.dailyChatHistory.slice(-800);
    }
  });
}

export function sameDayChatHistory(history = [], now = Date.now()) {
  const day = canaryDateKey(now);
  return (Array.isArray(history) ? history : [])
    .filter(item => item?.at && canaryDateKey(item.at) === day)
    .sort((a, b) => new Date(a.at) - new Date(b.at));
}

function getSameDayChatHistory(to, now = Date.now()) {
  const rows = getStore().whatsapp?.contacts?.[to]?.dailyChatHistory || [];
  return sameDayChatHistory(rows, now);
}

export function formatSameDayHistoryForDiscord(history = []) {
  return history.map(item => {
    const time = new Date(item.at).toLocaleTimeString('es-ES', {
      timeZone: 'Atlantic/Canary', hour: '2-digit', minute: '2-digit'
    });
    const icon = item.role === 'customer' ? '👤' : item.role === 'staff' ? '👨‍💼' : '🤖';
    const who = item.authorName || (item.role === 'customer' ? 'Cliente' : item.role === 'staff' ? 'Personal' : 'Zentral');
    return `[${time}] ${icon} **${who}:** ${String(item.text || '').replace(/\s+/g, ' ').trim()}`;
  }).join('\n');
}

function splitDiscordHistory(text, max = 1850) {
  const lines = String(text || '').split('\n');
  const chunks = [];
  let current = '';
  for (const line of lines) {
    const candidate = current ? `${current}\n${line}` : line;
    if (candidate.length > max && current) {
      chunks.push(current);
      current = line;
    } else current = candidate;
  }
  if (current) chunks.push(current);
  return chunks;
}

async function graphMessage(body, historyMeta = {}) {
  if (!config.whatsappAccessToken || !config.whatsappPhoneNumberId) {
    throw new Error('WhatsApp no está configurado: faltan WHATSAPP_ACCESS_TOKEN / WHATSAPP_PHONE_NUMBER_ID');
  }
  const payload = { messaging_product: 'whatsapp', ...body };
  if (body.to && !payload.recipient_type) payload.recipient_type = 'individual';
  const response = await fetch(waBase(), {
    method: 'POST',
    headers: {
      'authorization': `Bearer ${config.whatsappAccessToken}`,
      'content-type': 'application/json'
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000)
  });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
  if (!response.ok) {
    const msg = data?.error?.message || data?.raw || `HTTP ${response.status}`;
    const code = data?.error?.code ? ` code=${data.error.code}` : '';
    const subcode = data?.error?.error_subcode ? ` subcode=${data.error.error_subcode}` : '';
    // code=131030 = destinatario no está en la lista permitida del número
    // de prueba de Meta; hay que añadirlo en Meta > WhatsApp > API Setup.
    throw new Error(`WhatsApp Graph API ${response.status}${code}${subcode} para ${maskPhone(body.to)}: ${truncate(msg, 500)}`);
  }
  console.log(`[WHATSAPP SEND] ${body.type || 'mensaje'} → ${maskPhone(body.to)} aceptado por Meta`);
  const historyText = historyTextFromOutboundBody(body);
  if (historyText) {
    await appendDailyChatHistory(body.to, {
      role: historyMeta.role || 'assistant',
      authorName: historyMeta.authorName || 'Zentral',
      authorId: historyMeta.authorId || '',
      text: historyText,
      at: new Date().toISOString()
    }).catch(error => safeLogError('[WHATSAPP HISTORY OUT]', error));
  }
  return data;
}

export async function sendWhatsAppText(to, text, { previewUrl = true, historyRole = 'assistant', historyAuthorName = 'Zentral', historyAuthorId = '' } = {}) {
  return graphMessage({
    to,
    type: 'text',
    text: { preview_url: Boolean(previewUrl), body: truncate(guardedResponseText(text), 3900) }
  }, { role: historyRole, authorName: historyAuthorName, authorId: historyAuthorId });
}

export async function sendWhatsAppImage(to, imageUrl, caption = '') {
  if (!imageUrl || !/^https?:\/\//i.test(String(imageUrl))) return null;
  return graphMessage({
    to,
    type: 'image',
    image: {
      link: String(imageUrl),
      ...(caption ? { caption: truncate(guardedResponseText(caption), 900) } : {})
    }
  });
}

async function uploadWhatsAppMedia(buffer, filename = 'poster.jpg', contentType = 'image/jpeg') {
  const form = new FormData();
  form.set('messaging_product', 'whatsapp');
  form.set('file', new Blob([buffer], { type: contentType }), filename);
  const response = await fetch(waMediaBase(), {
    method: 'POST',
    headers: { 'authorization': `Bearer ${config.whatsappAccessToken}` },
    body: form,
    signal: AbortSignal.timeout(20000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data?.id) {
    throw new Error(`WhatsApp media upload ${response.status}: ${truncate(data?.error?.message || 'sin media id', 400)}`);
  }
  return data.id;
}

async function sendWhatsAppImageBuffer(to, buffer, filename, caption = '') {
  const ext = String(filename || '').toLowerCase();
  const contentType = ext.endsWith('.png') ? 'image/png' : ext.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
  const mediaId = await uploadWhatsAppMedia(buffer, filename || 'poster.jpg', contentType);
  return graphMessage({
    to,
    type: 'image',
    image: {
      id: mediaId,
      ...(caption ? { caption: truncate(guardedResponseText(caption), 900) } : {})
    }
  });
}

async function waitForTranscriptShareUrl(token, timeoutMs = 12000) {
  const startedAt = Date.now();
  let url = transcriptShareUrl(token);
  while (!url && Date.now() - startedAt < timeoutMs) {
    await new Promise(resolve => setTimeout(resolve, 300));
    url = transcriptShareUrl(token);
  }
  return url;
}

async function sendWhatsAppLongText(to, text, { previewUrl = false } = {}) {
  const clean = String(text || '').replace(/\r/g, '').trim();
  if (!clean) return;
  const max = 3400;
  let rest = clean;
  while (rest.length > max) {
    let cut = Math.max(rest.lastIndexOf('\n\n', max), rest.lastIndexOf('. ', max));
    if (cut < Math.floor(max * 0.6)) cut = max;
    const includeDot = rest[cut] === '.' ? 1 : 0;
    const chunk = rest.slice(0, cut + includeDot).trim();
    if (chunk) await sendWhatsAppText(to, chunk, { previewUrl });
    rest = rest.slice(cut + includeDot).trim();
  }
  if (rest) await sendWhatsAppText(to, rest, { previewUrl });
}

export async function sendWhatsAppButtons(to, body, buttons, { footer = 'Cines Zentral Center' } = {}) {
  const safe = (buttons || []).slice(0, 3).map((button, index) => ({
    type: 'reply',
    reply: {
      id: truncate(String(button.id || `btn:${index}`), 256),
      title: truncate(String(button.title || 'Opción'), 20)
    }
  }));
  if (!safe.length) return sendWhatsAppText(to, body);
  return graphMessage({
    to,
    type: 'interactive',
    interactive: {
      type: 'button',
      body: { text: truncate(guardedResponseText(body), 1024) },
      footer: footer ? { text: truncate(footer, 60) } : undefined,
      action: { buttons: safe }
    }
  });
}

export async function sendWhatsAppList(to, {
  header = 'Cines Zentral Center',
  body,
  button = 'Ver opciones',
  sections,
  footer = 'Cartelera y precios en tiempo real'
}) {
  let count = 0;
  const safeSections = [];
  for (const section of sections || []) {
    const rows = [];
    for (const row of section.rows || []) {
      if (count >= 10) break;
      rows.push({
        id: truncate(String(row.id), 200),
        title: truncate(String(row.title), 24),
        description: row.description ? truncate(String(row.description), 72) : undefined
      });
      count++;
    }
    if (rows.length) safeSections.push({ title: truncate(String(section.title || 'Opciones'), 24), rows });
    if (count >= 10) break;
  }
  if (!safeSections.length) return sendWhatsAppText(to, body || 'No hay opciones disponibles ahora mismo.');
  return graphMessage({
    to,
    type: 'interactive',
    interactive: {
      type: 'list',
      header: { type: 'text', text: truncate(header, 60) },
      body: { text: truncate(guardedResponseText(body || 'Elige una opción.'), 1024) },
      footer: footer ? { text: truncate(footer, 60) } : undefined,
      action: { button: truncate(button, 20), sections: safeSections }
    }
  });
}

async function markRead(messageId) {
  if (!messageId) return;
  const payload = {};
  if (config.whatsappMarkRead) payload.status = 'read';
  payload.message_id = messageId;
  if (config.whatsappTypingIndicator) payload.typing_indicator = { type: 'text' };
  if (!payload.status && !payload.typing_indicator) return;
  await graphMessage(payload).catch(() => {});
}

export function verifySignature(rawBody, signature) {
  // Fail-closed: sin WHATSAPP_APP_SECRET no se acepta ningún webhook.
  // Antes devolvía true y cualquiera que conociera la URL del túnel
  // podía inyectar mensajes de WhatsApp falsos (suplantar clientes,
  // abrir handoffs, disparar respuestas y gasto en Meta).
  if (!config.whatsappAppSecret) return false;
  if (!signature || !signature.startsWith('sha256=')) return false;
  const expected = `sha256=${crypto.createHmac('sha256', config.whatsappAppSecret).update(rawBody).digest('hex')}`;
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function alreadyProcessed(messageId) {
  if (!messageId) return false;

  // Esto ocurre ANTES de cualquier await: dos webhooks concurrentes con el mismo
  // wamid no pueden pasar los dos. El almacenamiento persistente sigue cubriendo
  // reinicios del proceso.
  if (liveProcessedMessageIds.has(messageId)) return true;
  liveProcessedMessageIds.add(messageId);
  if (liveProcessedMessageIds.size > MAX_LIVE_PROCESSED_IDS) {
    const first = liveProcessedMessageIds.values().next().value;
    if (first) liveProcessedMessageIds.delete(first);
  }

  const ids = getStore().whatsapp?.processedMessageIds || [];
  if (ids.includes(messageId)) return true;

  try {
    await mutate(state => {
      state.whatsapp ||= { processedMessageIds: [], contacts: {}, followers: {} };
      state.whatsapp.processedMessageIds ||= [];
      if (!state.whatsapp.processedMessageIds.includes(messageId)) {
        state.whatsapp.processedMessageIds.push(messageId);
      }
      if (state.whatsapp.processedMessageIds.length > MAX_PERSISTED_PROCESSED_IDS) {
        state.whatsapp.processedMessageIds = state.whatsapp.processedMessageIds.slice(-MAX_PERSISTED_PROCESSED_IDS);
      }
    });
  } catch (error) {
    // Si el guardado falla, el id ya quedó reservado en memoria: el
    // mensaje se procesa una vez y un reintento de Meta en este proceso
    // se ignora. Antes la excepción abortaba el resto del payload.
    safeLogError('[WHATSAPP DEDUPE]', error);
  }
  return false;
}

function canaryDateKey(value) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Atlantic/Canary', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date(value));
}

function shortDate(value) {
  return new Date(value).toLocaleDateString('es-ES', {
    timeZone: 'Atlantic/Canary', weekday: 'short', day: '2-digit', month: '2-digit'
  });
}

function shortTime(value) {
  return new Date(value).toLocaleTimeString('es-ES', {
    timeZone: 'Atlantic/Canary', hour: '2-digit', minute: '2-digit'
  });
}

function durationMinutes(movie) {
  const match = String(movie?.duration || '').match(/(\d{2,3})/);
  return match ? Number(match[1]) : null;
}

export function whatsappSessionSaleState(session, now = Date.now()) {
  const start = new Date(session.startAt).getTime();
  const minutes = (start - Number(now)) / 60000;
  if (minutes <= 0) return { state: 'started', online: false, minutes };
  if (minutes <= config.onlineSalesCutoffMinutes || session.onlineSalesOpen === false || !session.purchaseUrl) {
    return { state: 'boxoffice', online: false, minutes };
  }
  return { state: 'online', online: true, minutes };
}

export function sessionAvailableSeats(session) {
  const raw=session?.available;
  if(raw === null || raw === undefined || raw === '') return null;
  const value=Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function availabilityAgeMinutes(session, now=Date.now()) {
  const at=new Date(session?.availabilityUpdatedAt || 0).getTime();
  return Number.isFinite(at) && at > 0 ? Math.max(0,(Number(now)-at)/60000) : null;
}

function sessionAvailabilityLabel(session,{groupSize=null,compact=false}={}) {
  const available=sessionAvailableSeats(session);
  if(available==null)return '';
  const needed=Number(groupSize);
  const group=Number.isFinite(needed) && needed > 0
    ? (available >= needed ? ` · ✅ ${compact?'cabe':'hay sitio para el grupo'}` : ` · ⚠️ ${compact?'no cabe':'no alcanza para el grupo'}`)
    : '';
  return `${available} libre${available===1?'':'s'}${group}`;
}

function birthdayGroupSize(plan={}) {
  const children=Number(plan.children);
  const adults=Number(plan.adults);
  if(!Number.isFinite(children) || children <= 0)return null;
  return children + (Number.isFinite(adults) && adults > 0 ? adults : 0);
}

function birthdayAvailabilitySummary(plan={}) {
  if(!plan.movieKey || !plan.dateKeys?.length)return '';
  const target=plan.dateKeys[0];
  const groupSize=birthdayGroupSize(plan);
  const rows=sessionsForMovie(plan.movieKey,{futureOnly:false})
    .filter(session=>canaryDateKey(session.startAt)===target && sessionAvailableSeats(session)!=null)
    .sort((a,b)=>new Date(a.startAt)-new Date(b.startAt));
  if(!rows.length)return '';
  const lines=rows.slice(0,5).map(session=>{
    const seats=sessionAvailableSeats(session);
    const verdict=groupSize!=null ? (seats>=groupSize?'✅ suficiente ahora':'⚠️ insuficiente ahora') : '';
    return `• ${shortTime(session.startAt)}${session.room?` · Sala ${session.room}`:''} · *${seats} libres*${verdict?` · ${verdict}`:''}`;
  });
  const age=availabilityAgeMinutes(rows[0]);
  const freshness=age!=null && age>2 ? ` (actualizado hace ${Math.round(age)} min aprox.)` : '';
  return `🪑 *Disponibilidad publicada${freshness}:*\n${lines.join('\n')}\n_Es un contador en vivo y puede cambiar hasta que el personal confirme la reserva._`;
}

function normalizedTokens(text) {
  return normalizeText(text)
    .replace(/[^a-z0-9ñáéíóúü ]/gi, ' ')
    .split(/\s+/)
    .filter(token => token.length > 2 && !STOPWORDS.has(token));
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let left = i;
    let diag = i - 1;
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j];
      const val = Math.min(up + 1, left + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
      prev[j] = val;
      left = val;
    }
  }
  return prev[b.length];
}

function tokenMatches(queryToken, titleToken) {
  if (queryToken === titleToken) return true;
  if (titleToken.includes(queryToken) || queryToken.includes(titleToken)) return Math.min(queryToken.length, titleToken.length) >= 4;
  return queryToken.length >= 5 && titleToken.length >= 5 && levenshtein(queryToken, titleToken) <= 1;
}

export function rankWhatsAppMovies(text, live = cinemaLive()) {
  const query = normalizeText(text);
  if (!query) return [];
  const qTokens = normalizedTokens(query);
  const ranked = [];
  for (const movie of live.movies || []) {
    const title = normalizeText(movie.title);
    const tTokens = normalizedTokens(title);
    let score = 0;
    let matchedTokens = 0;
    if (query.includes(title)) score += 100;
    for (const qt of qTokens) {
      if (tTokens.some(tt => tokenMatches(qt, tt))) {
        score += 18;
        matchedTokens += 1;
      }
    }
    // Bonifica consultas que cubren buena parte del título y penaliza coincidencias
    // accidentales de una sola palabra genérica.
    const coverage = tTokens.length ? matchedTokens / tTokens.length : 0;
    if (matchedTokens >= 2) score += Math.round(coverage * 12);
    if (score >= 18) ranked.push({ movie, score, matchedTokens, coverage });
  }
  return ranked.sort((a,b)=>b.score-a.score || b.matchedTokens-a.matchedTokens || String(a.movie.title).localeCompare(String(b.movie.title),'es'));
}

export function movieMatchAmbiguity(text, live = cinemaLive()) {
  const ranked = rankWhatsAppMovies(text, live);
  if (ranked.length < 2) return { ambiguous:false, ranked };
  const [first, second] = ranked;
  // Una coincidencia exacta de título no necesita aclaración. En fuzzy matching,
  // si las dos mejores están prácticamente empatadas es más seguro preguntar.
  const ambiguous = first.score < 100 && second.score >= first.score - 3 && second.matchedTokens >= first.matchedTokens;
  return { ambiguous, ranked };
}

export function findWhatsAppMovie(text, live = cinemaLive()) {
  return rankWhatsAppMovies(text, live)[0]?.movie || null;
}


export function historicalMovieMatch(text, historyData = cinemaHistory()) {
  const rows = Object.values(historyData?.movies || {});
  if (!rows.length) return null;
  const ranked = rankWhatsAppMovies(text, { movies: rows });
  const best = ranked[0];
  if (!best || best.score < 18) return null;
  return { ...best, movie: best.movie };
}

function asksPastMovieStatus(text='') {
  const t=normalizeText(text);
  return /\b(?:todavia|aun|sigue|siguen|esta todavia|sigue estando|ya no esta|ya la quitaron|la quitaron|quitaron|se fue|salio de cartelera|salió de cartelera|ultima sesion|última sesion|ultima vez|última vez|hasta cuando estuvo|hasta que dia estuvo)\b/.test(t);
}

function longCanaryDate(value) {
  const d=new Date(value);
  if(!Number.isFinite(d.getTime()))return null;
  return new Intl.DateTimeFormat('es-ES',{timeZone:'Atlantic/Canary',day:'numeric',month:'long',year:'numeric'}).format(d);
}

export function historicalMovieStatusText(record, { now=Date.now() } = {}) {
  if(!record?.title)return null;
  const lastSessionAt=record.lastSessionAt || null;
  if(lastSessionAt && new Date(lastSessionAt).getTime() < now) {
    const date=longCanaryDate(lastSessionAt);
    return `Ya no está en cartelera. *${record.title}* tuvo su última sesión registrada en Zentral Center el *${date}*.`;
  }
  return `*${record.title}* no aparece en la cartelera actual. No tengo una última fecha de sesión suficientemente fiable para decirte cuándo salió.`;
}

const MINUTE_WORDS = new Map([
  ['cero', 0], ['cinco', 5], ['diez', 10], ['cuarto', 15], ['quince', 15],
  ['veinte', 20], ['veinticinco', 25], ['media', 30], ['treinta', 30], ['cuarenta', 40], ['cuarenta y cinco', 45]
]);

export function extractWhatsAppRequestedMinutes(text) { return parseRequestedMinutes(text); }

function localMinutesOfDay(value) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Atlantic/Canary', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date(value));
  const map = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return Number(map.hour) * 60 + Number(map.minute);
}

function sessionMatchesQuery(session, { dateKeys = [], requestedMinutes = null, timeMode = null, partOfDay = null, now = Date.now() } = {}) {
  const start = new Date(session.startAt).getTime();
  if (start <= now) return false;
  if (dateKeys?.length && !dateKeys.includes(canaryDateKey(session.startAt))) return false;
  const minutes = localMinutesOfDay(session.startAt);
  if (requestedMinutes != null) {
    if (timeMode === 'after' && minutes < requestedMinutes) return false;
    else if (timeMode === 'before' && minutes > requestedMinutes) return false;
    else if (!['after','before'].includes(timeMode) && Math.abs(minutes - requestedMinutes) > 75) return false;
  }
  if (!minutesInPartOfDay(minutes, partOfDay)) return false;
  return true;
}

function queryLabel({ dateKeys = [], label = '', requestedMinutes = null, timeMode = null, partOfDay = null } = {}) {
  const bits = [];
  if (label) bits.push(label);
  else if (dateKeys?.length === 1) bits.push(shortDate(`${dateKeys[0]}T12:00:00Z`));
  if (partOfDay === 'morning') bits.push('por la mañana');
  if (partOfDay === 'afternoon') bits.push('por la tarde');
  if (partOfDay === 'night') bits.push('por la noche');
  if (requestedMinutes != null) {
    const clock=`${String(Math.floor(requestedMinutes/60)).padStart(2,'0')}:${String(requestedMinutes%60).padStart(2,'0')}`;
    if(timeMode==='after')bits.push(`después de ${clock}`);
    else if(timeMode==='before')bits.push(`antes de ${clock}`);
    else bits.push(`sobre ${clock}`);
  }
  return bits.join(' ') || 'hoy';
}

function sessionsForMovie(movieKey, { futureOnly = false } = {}) {
  const now = Date.now();
  return (cinemaLive().sessions || [])
    .filter(session => session.movieKey === movieKey && (!futureOnly || new Date(session.startAt).getTime() > now))
    .sort((a, b) => new Date(a.startAt) - new Date(b.startAt));
}

async function ensureFreshCinema() {
  const live = cinemaLive();
  const updated = live.updatedAt ? new Date(live.updatedAt).getTime() : 0;
  const age = Date.now() - updated;
  if (!live.movies?.length || live.stale || age > config.whatsappCinemaMaxAgeMinutes * 60_000) {
    await refreshCinema().catch(error => safeLogError('[WHATSAPP CINEMA]', error));
  }
  return cinemaLive();
}

function greeting() {
  return '¡Buenas! 👋 ¿En qué podemos ayudarle?';
}

// --- v2.28: anti-saludos espontáneos -------------------------------------
// Tipos que NUNCA deben provocar respuesta: reacciones a mensajes del
// bot, stickers, eventos de sistema/efímeros y tipos desconocidos o no
// soportados. Antes todo lo no-texto caía en sendHome() y el cliente
// recibía un "¡Buenas!" sin haber escrito nada.
export const IGNORED_INBOUND_TYPES = new Set(['reaction', 'sticker', 'system', 'unsupported', 'ephemeral']);
// Tipos con contenido que el bot no puede procesar: aviso educado único
// con cooldown (salvo que traigan caption, que se procesa como texto).
export const MEDIA_INBOUND_TYPES = new Set(['audio', 'image', 'video', 'document', 'location', 'contacts', 'order']);

export function classifyWhatsAppInbound(message = {}) {
  const type = String(message?.type || '').toLowerCase();
  if (type === 'text') {
    return { kind: 'text', text: message.text?.body || '', actionId: null, historyText: message.text?.body || '' };
  }
  if (type === 'interactive') {
    const actionId = message.interactive?.button_reply?.id || message.interactive?.list_reply?.id || null;
    const historyText = message.interactive?.button_reply?.title || message.interactive?.list_reply?.title || actionId || '[Opción seleccionada]';
    return { kind: actionId ? 'action' : 'ignore', text: null, actionId, historyText, reason: actionId ? '' : 'interactive_sin_accion' };
  }
  if (type === 'button') {
    const actionId = message.button?.payload || message.button?.text || null;
    return { kind: actionId ? 'action' : 'ignore', text: null, actionId, historyText: message.button?.text || actionId || '[Botón pulsado]', reason: actionId ? '' : 'button_sin_accion' };
  }
  if (MEDIA_INBOUND_TYPES.has(type)) {
    const caption = String(message[type]?.caption || '').trim();
    if (caption) return { kind: 'text', text: caption, actionId: null, historyText: caption };
    return { kind: 'media', text: null, actionId: null, historyText: `[Mensaje ${type}]` };
  }
  // reaction/sticker/system/unsupported/ephemeral y cualquier tipo
  // futuro desconocido: silencio. Es más seguro no responder que
  // saludar espontáneamente.
  return { kind: 'ignore', text: null, actionId: null, historyText: `[Mensaje ${type || 'desconocido'}]`, reason: IGNORED_INBOUND_TYPES.has(type) ? type : 'tipo_desconocido' };
}

/**
 * ¿Es un mensaje re-entregado antiguo? Meta incluye message.timestamp
 * (segundos Unix). Tras cambiar webhook/túnel puede re-entregar
 * mensajes de horas antes; sin este filtro se procesaban como nuevos.
 * Sin timestamp válido no se descarta (no castigar payloads raros) y
 * un timestamp en el futuro tampoco (relojes desajustados).
 */
export function inboundAgeDecision(timestamp, { now = Date.now(), maxAgeMinutes = config.whatsappMaxInboundAgeMinutes } = {}) {
  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds) || seconds <= 0) return { stale: false, ageMinutes: null, reason: 'sin_timestamp' };
  const ageMinutes = (Number(now) - seconds * 1000) / 60000;
  if (!(maxAgeMinutes > 0)) return { stale: false, ageMinutes, reason: 'filtro_desactivado' };
  return { stale: ageMinutes > maxAgeMinutes, ageMinutes, reason: ageMinutes > maxAgeMinutes ? 'antiguo' : 'reciente' };
}

/**
 * Cooldown anti-saludo repetido: el mismo saludo no se reenvía por el
 * mismo mensaje entrante (triggerId) ni, sin mensaje nuevo del cliente
 * (triggerId nulo), dentro de la ventana de cooldown. Un mensaje nuevo
 * y distinto del cliente sí puede recibir saludo (p. ej. "hola" para
 * reiniciar un flujo).
 */
export function greetingCooldownDecision(contact = {}, { now = Date.now(), triggerId = null, cooldownMinutes = config.whatsappGreetingCooldownMinutes } = {}) {
  if (triggerId && contact?.lastGreetingTriggerId && contact.lastGreetingTriggerId === triggerId) {
    return { send: false, reason: 'mismo_mensaje' };
  }
  const last = Date.parse(contact?.lastGreetingAt || '');
  if (!triggerId && cooldownMinutes > 0 && Number.isFinite(last) && Number(now) - last < cooldownMinutes * 60000) {
    return { send: false, reason: 'cooldown' };
  }
  return { send: true, reason: 'ok' };
}

export function mediaNoticeCooldownDecision(contact = {}, { now = Date.now(), cooldownMinutes = config.whatsappMediaNoticeCooldownMinutes } = {}) {
  const last = Date.parse(contact?.lastMediaNoticeAt || '');
  if (cooldownMinutes > 0 && Number.isFinite(last) && Number(now) - last < cooldownMinutes * 60000) {
    return { send: false, reason: 'cooldown' };
  }
  return { send: true, reason: 'ok' };
}

async function recordContactNotice(to, patch) {
  await mutate(state => {
    state.whatsapp ||= { processedMessageIds: [], contacts: {}, followers: {} };
    state.whatsapp.contacts ||= {};
    state.whatsapp.contacts[to] = { ...(state.whatsapp.contacts[to] || {}), ...patch };
  }).catch(error => safeLogError('[WHATSAPP NOTICE]', error));
}

async function sendHome(to, options = {}) {
  // En WhatsApp priorizamos conversación natural. No presentamos al bot ni
  // soltamos un catálogo de ejemplos al primer “hola”.
  const triggerId = typeof options === 'object' && options ? (options.triggerId || null) : null;
  const contact = getStore().whatsapp?.contacts?.[to] || {};
  const decision = greetingCooldownDecision(contact, { triggerId });
  if (!decision.send) {
    console.log(`[WHATSAPP GREETING] saludo suprimido (${decision.reason}) para ${maskPhone(to)}`);
    return null;
  }
  const result = await sendWhatsAppText(to, greeting());
  await recordContactNotice(to, { lastGreetingAt: new Date().toISOString(), lastGreetingTriggerId: triggerId || contact.lastGreetingTriggerId || null });
  return result;
}

async function sendMediaNotice(to) {
  const contact = getStore().whatsapp?.contacts?.[to] || {};
  const decision = mediaNoticeCooldownDecision(contact);
  if (!decision.send) {
    console.log(`[WHATSAPP MEDIA] aviso multimedia suprimido (${decision.reason}) para ${maskPhone(to)}`);
    return null;
  }
  const result = await sendWhatsAppText(to, 'Perdone, no puedo escuchar audios ni ver imágenes o documentos por aquí. ¿Me lo escribe en un mensaje de texto, por favor?');
  await recordContactNotice(to, { lastMediaNoticeAt: new Date().toISOString() });
  return result;
}

async function sendMovieList(to, { requestedMinutes = null, timeMode = null, dateQuery = null, partOfDay = null, notice = '' } = {}) {
  const live = await ensureFreshCinema();
  const now = Date.now();
  const parsed = dateQuery || { dateKeys: [canaryDateKey(now)], label: 'hoy', explicit: false, partOfDay: null };
  const dateKeys = parsed.dateKeys?.length ? parsed.dateKeys : [canaryDateKey(now)];
  const effectivePart = partOfDay || parsed.partOfDay || null;
  let sessions = (live.sessions || []).filter(session => sessionMatchesQuery(session, { dateKeys, requestedMinutes, timeMode, partOfDay: effectivePart, now }));
  const movieKeys = [...new Set(sessions.map(session => session.movieKey))];
  const movies = movieKeys.map(key => live.movies.find(movie => movie.key === key)).filter(Boolean);

  await updateConversationContext(to, {
    dateKeys, dateLabel: parsed.label || '', requestedMinutes, timeMode, partOfDay: effectivePart,
    lastTopic: 'showtimes', lastMovieKey: null, lastMovieOptions: movies.map(movie => movie.key), lastSessionOptions: []
  });

  if (!movies.length) {
    const when = queryLabel({ dateKeys, label: parsed.label, requestedMinutes, timeMode, partOfDay: effectivePart });
    const next = (live.sessions || []).filter(s => new Date(s.startAt).getTime() > now).sort((a,b)=>new Date(a.startAt)-new Date(b.startAt))[0];
    const loadedKeys=[...new Set((live.sessions||[]).map(x=>canaryDateKey(x.startAt)))].sort();
    const beyondLoaded=loadedKeys.length && dateKeys.some(k=>k>loadedKeys[loadedKeys.length-1]);
    const nextHint = beyondLoaded
      ? '\n\nEse día todavía no tiene la cartelera publicada (suele salir 1-2 semanas antes). Si quiere, le aviso en cuanto se publique.'
      : next ? `\n\nLa siguiente sesión verificada que veo es *${shortDate(next.startAt)} a las ${shortTime(next.startAt)}*.` : '';
    return sendWhatsAppButtons(to, `No me sale ninguna sesión *${when}*.${nextHint}`, [
      { id: 'menu:allmovies', title: '🎬 Ver películas' },
      { id: 'menu:live', title: '🟢 En directo' },
      { id: 'human:request', title: '👤 Personal' }
    ]);
  }
  const rows = movies.slice(0, 10).map(movie => {
    const movieSessions = sessions.filter(session => session.movieKey === movie.key).slice(0, 3);
    return {
      id: `movie:${movie.key}`,
      title: movie.title,
      description: movieSessions.map(session => shortTime(session.startAt)).join(' · ') || 'Ver sesiones'
    };
  });
  const when = queryLabel({ dateKeys, label: parsed.label, requestedMinutes, timeMode, partOfDay: effectivePart });
  return sendWhatsAppList(to, {
    header: '🎞️ Cartelera Zentral',
    body: `${notice ? `${notice}\n\n` : ''}Sesiones verificadas *${when}*. Elige una película para ver horarios, ficha y compra directa.`,
    button: 'Elegir película',
    sections: [{ title: 'Películas', rows }]
  });
}

async function sendMovieClarification(to, ranked, ctx = {}) {
  const candidates=(ranked||[]).slice(0,6).map(row=>row.movie).filter(Boolean);
  if(!candidates.length)return sendWhatsAppText(to,'No he podido identificar bien la película. Dígame parte del título y lo intento de nuevo.');
  await updateConversationContext(to,{
    lastTopic:'showtimes',
    lastMovieOptions:candidates.map(movie=>movie.key),
    lastSessionOptions:[],
    lastMovieKey:null,
    dateKeys:ctx.dateKeys||[],
    dateLabel:ctx.dateLabel||'',
    requestedMinutes:ctx.requestedMinutes??null,
    timeMode:ctx.timeMode||null,
    partOfDay:ctx.partOfDay||null
  });
  return sendWhatsAppList(to,{
    header:'🎬 ¿Cuál película?',
    body:'He encontrado más de una posibilidad y prefiero que elija antes de darle horarios equivocados.',
    button:'Elegir película',
    sections:[{title:'Coincidencias',rows:candidates.map(movie=>({id:`movie:${movie.key}`,title:truncate(movie.title,24),description:[movie.duration,movie.ageRating,'Español'].filter(Boolean).join(' · ').slice(0,72)||'Ver sesiones'}))}]
  });
}

async function sendAllMovies(to) {
  const live = await ensureFreshCinema();
  const rows = (live.movies || []).slice(0, 10).map(movie => ({
    id: `movie:${movie.key}`,
    title: movie.title,
    description: [movie.duration, movie.ageRating].filter(Boolean).join(' · ') || 'Ver sesiones'
  }));
  if (!rows.length) return sendWhatsAppText(to, '⚠️ Ahora mismo no tengo una cartelera actualizada disponible.');
  return sendWhatsAppList(to, {
    header: '🎬 Películas',
    body: 'Elige una película para ver sus próximas sesiones, comprar o abrir el tráiler oficial en castellano.',
    button: 'Ver películas',
    sections: [{ title: 'Cartelera', rows }]
  });
}

function sessionDescription(session) {
  const sale = whatsappSessionSaleState(session);
  const room = session.room ? `Sala ${session.room}` : 'Sala por confirmar';
  const availability=sessionAvailabilityLabel(session,{compact:true});
  if (sale.online) return [room,availability,'Compra online'].filter(Boolean).join(' · ').slice(0,72);
  if (sale.state === 'boxoffice') return [room,availability,'Taquilla'].filter(Boolean).join(' · ').slice(0,72);
  return [room,availability,'En curso / iniciada'].filter(Boolean).join(' · ').slice(0,72);
}

function whatsappFollowersFor(movieKey) {
  return getStore().whatsapp?.followers?.[movieKey] || [];
}

function isWhatsAppFollowing(to, movieKey) {
  return whatsappFollowersFor(movieKey).includes(String(to));
}

async function setWhatsAppFollowing(to, movieKey, enabled) {
  const following = Boolean(enabled);
  await mutate(state => {
    state.whatsapp ||= { processedMessageIds: [], contacts: {}, followers: {} };
    state.whatsapp.followers ||= {};
    const list = state.whatsapp.followers[movieKey] ||= [];
    const value = String(to);
    const index = list.indexOf(value);
    if (following && index < 0) list.push(value);
    if (!following && index >= 0) list.splice(index, 1);
    if (!list.length) delete state.whatsapp.followers[movieKey];
  });
  return following;
}

async function toggleWhatsAppFollowing(to, movieKey) {
  return setWhatsAppFollowing(to, movieKey, !isWhatsAppFollowing(to, movieKey));
}

async function sendMovieDetails(to, movie, options = {}) {
  await ensureFreshCinema();
  const ctx = conversationContext(to);
  const dateKeys = options.dateKeys ?? ctx.dateKeys ?? [];
  const requestedMinutes = options.requestedMinutes ?? ctx.requestedMinutes ?? null;
  const timeMode = options.timeMode ?? ctx.timeMode ?? null;
  const partOfDay = options.partOfDay ?? ctx.partOfDay ?? null;
  let sessions = sessionsForMovie(movie.key, { futureOnly: true });
  if (dateKeys?.length || requestedMinutes != null || partOfDay) {
    sessions = sessions.filter(session => sessionMatchesQuery(session, { dateKeys, requestedMinutes, timeMode, partOfDay }));
  }
  sessions = sessions.slice(0, 8);
  await updateConversationContext(to, { lastMovieKey: movie.key, lastTopic: 'movie', dateKeys, requestedMinutes, timeMode, partOfDay, lastSessionOptions: sessions.map(session => session.id), lastMovieOptions: [movie.key] });
  const meta = [movie.duration, movie.ageRating, 'Español'].filter(Boolean).join(' · ');
  const cleanSynopsis = String(movie.synopsis || '').replace(/\s+/g, ' ').trim();
  const synopsisInCaption = config.whatsappCostSaver && cleanSynopsis && cleanSynopsis.length <= 650;
  const caption = [
    `🎬 *${movie.title}*${meta ? `\n${meta}` : ''}`,
    synopsisInCaption ? `\n\n📝 ${cleanSynopsis}` : ''
  ].filter(Boolean).join('');

  let posterSent = false;
  if (movie.posterUrl) {
    try {
      const poster = await posterAttachment(movie);
      if (poster?.attachment) {
        await sendWhatsAppImageBuffer(to, poster.attachment, poster.name, caption);
      } else {
        await sendWhatsAppImage(to, poster?.url || movie.posterUrl, caption);
      }
      posterSent = true;
    } catch (error) {
      safeLogError('[WHATSAPP POSTER]', error);
    }
  }
  if (!posterSent) await sendWhatsAppText(to, caption, { previewUrl: false });

  // Cost saver: si la sinopsis cabe, viaja con el póster. Solo usamos un mensaje
  // adicional cuando hace falta para no cortar una sinopsis larga.
  if (cleanSynopsis && !synopsisInCaption) {
    await sendWhatsAppLongText(to, `📝 *Sinopsis*\n${cleanSynopsis}`, { previewUrl: false });
  }

  const followTitle = isWhatsAppFollowing(to, movie.key) ? '🔕 No avisar' : '🔔 Avisarme';
  const actionRows = [
    { id: `trailer:${movie.key}`, title: '▶️ Ver tráiler', description: 'Tráiler oficial en castellano' },
    ...(config.whatsappFollowEnabled ? [{ id: `follow:${movie.key}`, title: followTitle, description: 'Cambios reales en sus sesiones' }] : [])
  ];
  const sections = [{ title: 'Película', rows: actionRows }];
  if (sessions.length) {
    sections.push({
      title: 'Próximas sesiones',
      rows: sessions.map(session => ({
        id: `session:${session.id}`,
        title: `${shortDate(session.startAt)} · ${shortTime(session.startAt)}`,
        description: sessionDescription(session)
      }))
    });
  }

  const nextSessionLine = sessions.length ? (() => {
    const first = sessions[0];
    const mins = Math.max(0, Math.round((new Date(first.startAt).getTime() - Date.now()) / 60000));
    return mins <= 90 ? `La próxima sesión es a las *${shortTime(first.startAt)}*${mins > 0 ? ` (en ${mins} min)` : ''}.\n\n` : '';
  })() : '';

  return sendWhatsAppList(to, {
    header: `🎬 ${truncate(movie.title, 45)}`,
    body: `${options.notice ? `${options.notice}\n\n` : ''}${options.extraText ? `${options.extraText}\n\n` : ''}${sessions.length
      ? `${nextSessionLine}Tráiler, avisos y compra directa de sesiones en un solo menú.`
      : 'No hay próximas sesiones verificadas ahora mismo, pero puede ver el tráiler o activar avisos.'}`,
    button: 'Opciones',
    sections,
    footer: 'Cines Zentral Center'
  });
}

async function sendSessionPurchase(to, session) {
  const live = cinemaLive();
  const movie = live.movies.find(item => item.key === session.movieKey);
  const sale = whatsappSessionSaleState(session);
  const seats=sessionAvailableSeats(session);
  const availabilityLine=seats!=null ? `\n🪑 *${seats} butacas libres* según el contador de Zentral.` : '';
  const heading = `🎟️ *${movie?.title || 'Sesión'}*\n${formatDateTime(session.startAt)}${session.room ? ` · Sala ${session.room}` : ''}${availabilityLine}`;
  if (sale.state === 'started') {
    return sendWhatsAppButtons(to, `${heading}\n\n🟢 Esta sesión ya ha empezado.`, [
      { id: movie ? `trailer:${movie.key}` : 'menu:showtimes', title: '▶️ Tráiler' },
      { id: 'menu:showtimes', title: '🎞️ Cartelera' },
      { id: 'menu:home', title: '🏠 Menú' }
    ]);
  }
  if (!sale.online) {
    return sendWhatsAppButtons(to, `${heading}\n\n🔒 La venta online ya está cerrada porque faltan ${config.onlineSalesCutoffMinutes} minutos o menos.\n🏪 Puedes comprar la entrada directamente en *taquilla*.`, [
      { id: movie ? `trailer:${movie.key}` : 'menu:showtimes', title: '▶️ Tráiler' },
      { id: 'menu:showtimes', title: '🎞️ Otras sesiones' },
      { id: 'menu:home', title: '🏠 Menú' }
    ]);
  }
  const cleanPurchaseUrl = normalizeKinetikePurchaseUrl(session.purchaseUrl);
  if (!cleanPurchaseUrl) {
    return sendWhatsAppButtons(to, `${heading}\n\n⚠️ Para esta sesión Kinetike no está dando un enlace de compra válido. Puedes comprarla en taquilla o elegir otra sesión.`, [
      { id: 'menu:showtimes', title: '🎞️ Otras sesiones' },
      { id: movie ? `trailer:${movie.key}` : 'menu:showtimes', title: '▶️ Tráiler' },
      { id: 'human:request', title: '👤 Personal' }
    ]);
  }
  session.purchaseUrl = cleanPurchaseUrl;
  const purchaseText = `${heading}

✅ Venta online disponible.

🎟️ *Comprar directamente esta sesión:*
${cleanPurchaseUrl}`;
  if (config.whatsappCostSaver) return sendWhatsAppText(to, purchaseText);
  await sendWhatsAppText(to, purchaseText);
  return sendWhatsAppButtons(to, '¿Quieres hacer algo más?', [
    { id: movie ? `trailer:${movie.key}` : 'menu:showtimes', title: '▶️ Tráiler' },
    { id: 'menu:showtimes', title: '🎞️ Cartelera' },
    { id: 'menu:home', title: '🏠 Menú' }
  ]);
}

function products() { return cinemaConfig()?.products || {}; }

function priceCategoryText(category) {
  const c = cinemaConfig();
  const p = products();
  const lines = [];
  const add = items => (items || []).forEach(item => lines.push(`• ${item.label} — ${money(item.price)}`));
  if (category === 'tickets') {
    lines.push('🎟️ *Entradas*');
    for (const item of c?.prices || []) lines.push(`• ${item.label} — ${money(item.price)}${item.note ? ` · ${item.note}` : ''}`);
  } else if (category === 'combos') {
    lines.push('🍿 *Combos*');
    for (const combo of c?.combos || []) {
      lines.push(`\n*${combo.name} — ${money(combo.price)}*`);
      lines.push(...(combo.items || []).map(item => `• ${item}`));
      if (combo.drinkOptions?.length) lines.push(`Refrescos de grifo: ${combo.drinkOptions.join(' · ')}`);
      if (combo.note) lines.push(combo.note);
    }
  } else if (category === 'popcorn') {
    lines.push('🍿 *Cotufas / palomitas*'); add(p.popcorn);
  } else if (category === 'fountain') {
    lines.push('🥤 *Refrescos de grifo*'); add(p.fountain);
    if (p.fountainOptions?.length) lines.push(`\nSabores: ${p.fountainOptions.join(' · ')}`);
  } else if (category === 'drinks') {
    lines.push('🧃 *Bebidas / latas*'); add(p.drinks);
  } else if (category === 'chocolates') {
    lines.push('🍫 *Chocolates*'); add(p.chocolates);
  } else if (category === 'snacks') {
    lines.push('🥔 *Papas / snacks*'); add(p.snacks);
  } else if (category === 'candy') {
    lines.push('🍬 *Chuches / caramelos*'); add(p.candy);
  }
  return lines.join('\n');
}

async function sendPricesMenu(to) {
  return sendWhatsAppList(to, {
    header: '💶 Precios Zentral',
    body: 'Elige una categoría. Los combos incluyen refresco de grifo; las latas y botellas aparecen aparte.',
    button: 'Ver precios',
    sections: [
      { title: 'Cine', rows: [
        { id: 'price:tickets', title: '🎟️ Entradas', description: 'Tarifas de cine' },
        { id: 'price:combos', title: '🍿 Combos', description: 'Cotufas + refresco de grifo' },
        { id: 'price:popcorn', title: '🍿 Cotufas', description: 'Pequeña, mediana y grande' },
        { id: 'price:fountain', title: '🥤 Refrescos grifo', description: 'Coca-Cola, Sprite, Fanta…' }
      ]},
      { title: 'Bar', rows: [
        { id: 'price:drinks', title: '🧃 Bebidas / latas', description: 'Agua, Nestea, Aquarius, Monster…' },
        { id: 'price:chocolates', title: '🍫 Chocolates', description: 'Toblerone, Kinder, Twix…' },
        { id: 'price:snacks', title: '🥔 Papas / snacks', description: 'Pringles, Doritos, Takis…' },
        { id: 'price:candy', title: '🍬 Chuches', description: 'Gominolas y regaliz' }
      ]}
    ]
  });
}

async function sendInfoMenu(to) {
  return sendWhatsAppList(to, {
    header: 'ℹ️ Información Zentral',
    body: '¿Qué necesitas saber?',
    button: 'Elegir',
    sections: [{ title: 'Información', rows: [
      { id: 'info:parking', title: '🚗 Parking', description: '3 horas gratis con entrada' },
      { id: 'info:birthdays', title: '🎂 Cumpleaños', description: 'Packs infantiles' },
      { id: 'info:location', title: '📍 Ubicación', description: 'Playa de las Américas' },
      { id: 'menu:live', title: '🟢 En directo', description: 'Qué se proyecta ahora' },
      { id: 'human:request', title: '👤 Hablar con personal', description: 'Atención humana desde el cine' }
    ]}]
  });
}

async function sendInfo(to, kind) {
  const c = cinemaConfig();
  if (kind === 'parking') {
    return sendWhatsAppButtons(to, '🚗 *Parking*\n\nTiene *3 horas gratis* con su entrada de cine. Guarde el ticket del parking, pida la validación en taquilla y úsela en el cajero antes de salir.\n\nEntrada del parking: C. Noelia Afonso Cabrera, 38660 Playa de las Américas.', [
      { id: 'menu:showtimes', title: '🎞️ Cartelera' }, { id: 'menu:home', title: '🏠 Menú' }
    ]);
  }
  if (kind === 'birthdays') {
    return sendWhatsAppText(to, birthdayOverviewText(c));
  }
  if (kind === 'location') {
    return sendWhatsAppButtons(to, `📍 *Cines Zentral Center*\nAvda. Antonio Domínguez, 5\n38660 Playa de las Américas · Arona · Tenerife\n\n📞 ${c?.business?.phone || '600 907 823'}\n🌐 ${c?.business?.website || config.website}`, [
      { id: 'menu:showtimes', title: '🎞️ Cartelera' }, { id: 'menu:home', title: '🏠 Menú' }
    ]);
  }
}

export function whatsappLiveText(now = Date.now()) {
  const live = cinemaLive();
  const today = canaryDateKey(now);
  const movies = new Map((live.movies || []).map(movie => [movie.key, movie]));
  const blocks = [];
  for (const room of ['1', '2', '3', '4']) {
    const sessions = (live.sessions || [])
      .filter(session => String(session.room || '') === room && canaryDateKey(session.startAt) === today)
      .sort((a, b) => new Date(a.startAt) - new Date(b.startAt));
    let current = null;
    for (const session of sessions) {
      const movie = movies.get(session.movieKey);
      const duration = durationMinutes(movie);
      if (!duration) continue;
      const start = new Date(session.startAt).getTime();
      const end = start + duration * 60000;
      if (start <= now && now < end) { current = { session, movie, start, end }; break; }
    }
    const next = sessions.find(session => new Date(session.startAt).getTime() > now);
    if (current) {
      const remaining = Math.max(0, Math.ceil((current.end - now) / 60000));
      blocks.push(`🟢 *Sala ${room} · EN CURSO*\n${current.movie?.title || 'Película'}\n${shortTime(current.start)} → ${shortTime(current.end)} aprox. · quedan ~${remaining} min`);
    } else if (next) {
      const movie = movies.get(next.movieKey);
      const sale = whatsappSessionSaleState(next, now);
      const status = sale.minutes <= 15 ? 'EMPIEZA YA' : sale.minutes <= 45 ? 'EMPIEZA PRONTO' : 'PRÓXIMA';
      blocks.push(`${sale.minutes <= 15 ? '🟠' : sale.minutes <= 45 ? '🟡' : '🔵'} *Sala ${room} · ${status}*\n${movie?.title || 'Película'} · ${shortTime(next.startAt)}${sale.online ? ' · compra online disponible' : ' · venta en taquilla'}`);
    } else {
      blocks.push(`⚫ *Sala ${room} · FINALIZADO POR HOY*`);
    }
  }
  return `🎬 *Zentral Center · EN DIRECTO*\n\n${blocks.join('\n\n')}`;
}

async function sendLive(to) {
  await ensureFreshCinema();
  return sendWhatsAppButtons(to, whatsappLiveText(), [
    { id: 'menu:showtimes', title: '🎞️ Cartelera' },
    { id: 'menu:prices', title: '💶 Precios' },
    { id: 'menu:home', title: '🏠 Menú' }
  ]);
}

async function sendTrailer(to, movie) {
  const trailer = await resolveTrailer(movie);
  if (!trailer?.url) {
    return sendWhatsAppButtons(to, `⚠️ No he podido verificar un tráiler oficial en castellano para *${movie.title}* ahora mismo.`, [
      { id: `movie:${movie.key}`, title: '🎬 Volver a peli' },
      { id: 'menu:showtimes', title: '🎞️ Cartelera' }
    ]);
  }
  const trailerText = `▶️ *Tráiler de ${movie.title}*
Prioridad: oficial y castellano de España.

${trailer.url}`;
  if (config.whatsappCostSaver) return sendWhatsAppText(to, trailerText);
  await sendWhatsAppText(to, trailerText);
  return sendWhatsAppButtons(to, '¿Qué quiere hacer después?', [
    { id: `movie:${movie.key}`, title: '🎟️ Ver sesiones' },
    { id: 'menu:showtimes', title: '🎞️ Cartelera' },
    { id: 'menu:home', title: '🏠 Menú' }
  ]);
}


function findMatchingSession(movie, requestedMinutes, dateQuery = null, partOfDay = null, timeMode = null) {
  if (!movie || requestedMinutes == null) return null;
  const now = Date.now();
  const future = sessionsForMovie(movie.key, { futureOnly: true });
  if (!future.length) return null;
  const dateKeys = dateQuery?.dateKeys?.length ? dateQuery.dateKeys : [canaryDateKey(now)];
  const pool = future.filter(session => sessionMatchesQuery(session, { dateKeys, requestedMinutes, timeMode, partOfDay: partOfDay || dateQuery?.partOfDay, now }));
  if (!pool.length) return null;
  return [...pool]
    .map(session => ({ session, diff: Math.abs(localMinutesOfDay(session.startAt) - requestedMinutes) }))
    .sort((a, b) => a.diff - b.diff)[0];
}

export function specificServiceAnswer(rawText) {
  const t=normalizeText(rawText);
  if(/parque infantil|parque para ninos|zona de juegos|ludoteca|parque de bolas|zona infantil/.test(t)) {
    return 'No, actualmente no disponemos de parque infantil, ludoteca ni zona de juegos.';
  }
  if(/\b3d\b|sesiones 3d|peliculas 3d/.test(t)) {
    return '🎬 Actualmente no hay sesiones 3D en Zentral Center.';
  }
  if(/\bpiscina\b/.test(t)) {
    return 'No, no tenemos piscina; somos un cine. Puedo ayudarle con la cartelera, precios o cumpleaños.';
  }
  if(/\b(?:perro|mascota|gato)\b/.test(t)) {
    if(/guia|guía|asistencia|lazarillo/.test(t)) return 'Para perros guía o de asistencia, mejor se lo confirma directamente el personal para que le indiquen el acceso. Le paso con ellos si quiere.';
    return 'No me consta que se pueda entrar con mascotas a las salas. Si es un perro guía o de asistencia, se lo confirma el personal.';
  }
  if(/gaming|videojuegos|eventos gaming/.test(t)) {
    return '🎮 Actualmente Zentral Center no ofrece actividades de gaming ni eventos de videojuegos.';
  }
  return null;
}

function cinemaLanguageAnswer(movie = null) {
  return movie
    ? `🎬 *${movie.title}* se proyecta en *español*. Actualmente Zentral Center no ofrece sesiones VOSE ni en otros idiomas.`
    : '🎬 Actualmente las películas de Zentral Center se proyectan en *español*. No tenemos sesiones VOSE ni en otros idiomas.';
}

function roomCapacityAnswer(rawText) {
  const t=normalizeText(rawText);
  const rooms=cinemaConfig()?.business?.rooms||{};
  const match=t.match(/\bsala\s*([1-4])\b/);
  if(match) {
    const capacity=Number(rooms[match[1]]||0);
    return capacity
      ? `🏛️ La *Sala ${match[1]}* tiene una capacidad configurada de *${capacity} personas*.`
      : `No tengo el aforo de la Sala ${match[1]} verificado ahora mismo.`;
  }
  if(/cuanta gente cabe|cuánta gente cabe|capacidad de la sala|aforo de las salas|caben todos|cabe todo el grupo/.test(t)) {
    const lines=Object.entries(rooms).map(([room,capacity])=>`• Sala ${room}: ${capacity} personas`);
    return lines.length?`🏛️ *Capacidad de las salas*\n${lines.join('\n')}`:'No tengo el aforo de las salas verificado ahora mismo.';
  }
  return null;
}

function unknownPolicyAnswer(kind) {
  const answers={
    accessibility:'♿ Todas nuestras salas tienen *2 espacios para sillas de ruedas*, en la *fila 1* (la más cercana a la pantalla). El acompañante paga su entrada normal.\n\n🚪 La entrada accesible es *por detrás de la entrada del hotel*.',
    payment_methods:'💳 Aceptamos *tarjeta y efectivo* en taquilla y en el bar.',
    outside_food:'🍿 Por norma de la casa no se entra con comida o bebida de fuera; tenemos bar con palomitas, refrescos y combos. Si es por una necesidad especial (alergias, comida de bebé), se lo confirma directamente el personal.',
    groups:'👥 Para grupos, colegios, empresas o reservas especiales necesitamos que el personal confirme disponibilidad y condiciones. Puedo avisarles desde aquí.',
    child_pays:'👶 Con *3 años o menos no paga* entrada. Con más de 3 años ya paga su entrada (precio reducido de niño según la sesión).',
    seat_layout:'💺 Las filas se cuentan desde la pantalla: la *fila 1 es la de abajo, la más cercana a la pantalla*, y la última fila es la de arriba del todo, la más alejada. En sesiones de colegios el grupo suele ocupar la sala completa.'
  };
  return answers[kind]||null;
}

function sessionEndLine(movie, session) {
  const minutes=durationMinutes(movie);
  if(!minutes)return null;
  const end=new Date(new Date(session.startAt).getTime()+minutes*60_000);
  return `${shortTime(session.startAt)} → *${shortTime(end)} aprox.*${session.room?` · Sala ${session.room}`:''}`;
}

function mismatchNotice(dateQuery) {
  const m=dateQuery?.weekdayMismatch;
  if(!m)return '';
  const dateText=new Intl.DateTimeFormat('es-ES',{day:'2-digit',month:'2-digit',year:'numeric',timeZone:'UTC'}).format(new Date(`${m.dateKey}T12:00:00Z`));
  return `ℹ️ El ${dateText} cae en *${m.actual}*, no en ${m.requested}. He usado la fecha ${dateText} para no darle horarios equivocados.`;
}

function ticketPriceByLabel(c, pattern, fallback = null) {
  const row = (c?.prices || []).find(item => pattern.test(normalizeText(item.label)));
  return row ? Number(row.price) : fallback;
}

function specificPriceAnswer(rawText, dateQuery=null, requestedMinutes=null) {
  const t = normalizeText(rawText);
  if(/agua con gas|conguitos|chupetes?|chupa chups?/.test(t)) return 'ℹ️ Ese producto no figura en la carta actual de Zentral Center.';
  const c = cinemaConfig();
  const p = products();
  const comboMatch = t.match(/\bcombo\s*([1-4])\b/);
  if (comboMatch) {
    const combo=(c?.combos||[]).find(x=>normalizeText(x.name).includes(`combo ${comboMatch[1]}`));
    if(combo)return `🍿 *${combo.name} — ${money(combo.price)}*\n${(combo.items||[]).map(x=>`• ${x}`).join('\n')}${combo.note?`\n${combo.note}`:''}`;
  }

  // Tarifas reducidas personales prevalecen sobre el día.
  const reducedRules = [
    [/estudiant/,/estudiant/], [/pension|jubil|mayor de 60/,/pension/], [/menor.*7|nino.*7/,/menores de 7/]
  ];
  for(const [ask,label] of reducedRules) if(ask.test(t)) {
    const row=(c?.prices||[]).find(x=>label.test(normalizeText(x.label)));
    if(row){const proof=/estudiant/.test(normalizeText(row.label))?' Hay que enseñar el *carnet de estudiante*.':/pension/.test(normalizeText(row.label))?' Hay que enseñar el *DNI*.':'';return `🎟️ *${row.label}: ${money(row.price)}*${row.note?`\n${row.note}`:''}${proof}`;}
  }

  const asksTicket=/entrada|adulto|ticket|cine/.test(t) || /\b(?:precio|cuanto cuesta|tarifa|vale|coste|costar)\b/.test(t);
  const dateKey=dateQuery?.dateKeys?.length===1?dateQuery.dateKeys[0]:null;
  if(asksTicket && dateKey) {
    const rule=ticketDayPricingRule(dateKey,requestedMinutes,rawText);
    const normal=ticketPriceByLabel(c,/entrada normal/,6.5);
    const audience=ticketPriceByLabel(c,/dia del espectador/,5);
    const matinee=ticketPriceByLabel(c,/matinal domingo/,5);
    const price=rule.kind==='audience'?audience:rule.kind==='matinee'?matinee:normal;
    const when=shortDate(`${dateKey}T12:00:00Z`);
    return `🎟️ *Entrada ${when}: ${money(price)}*\n${rule.reason}.${rule.kind==='audience'?' Recuerda: no se aplica en festivos.':''}`;
  }

  const ticketRules = [
    [/normal|adulto/,/entrada normal/],
    [/miercoles|jueves|dia del espectador/,/dia del espectador/],
    [/domingo.*12|matinal/,/matinal domingo/]
  ];
  for(const [ask,label] of ticketRules) if(ask.test(t)) {
    const row=(c?.prices||[]).find(x=>label.test(normalizeText(x.label)));
    if(row)return `🎟️ *${row.label}: ${money(row.price)}*${row.note?`\n${row.note}`:''}`;
  }

  const pools=[...(p.popcorn||[]),...(p.fountain||[]),...(p.drinks||[]),...(p.chocolates||[]),...(p.snacks||[]),...(p.candy||[])];
  let best=null;
  for(const item of pools){
    const label=normalizeText(item.label); const tokens=label.split(/\s+/).filter(x=>x.length>2);
    let score=t.includes(label)?100:tokens.filter(tok=>t.includes(tok)).length*15;
    if(score>(best?.score||0))best={item,score};
  }
  if(best?.score>=15)return `💶 *${best.item.label}: ${money(best.item.price)}*`;
  return null;
}

function calculateTicketQuote(rawText, previous = null, options = {}) {
  const c=cinemaConfig();
  const parsed=parsePeopleQuote(rawText);
  const q={...(previous||{})};
  if(parsed.adults!==undefined)q.adults=parsed.adults;
  if(parsed.children!==undefined)q.children=parsed.children;
  if(parsed.ages?.length)q.ages=parsed.ages;
  if(parsed.discountedAdults)q.discountedAdults=parsed.discountedAdults;

  if(options.dateKeys?.length) q.dateKeys=options.dateKeys;
  if(options.dateLabel) q.dateLabel=options.dateLabel;
  if(options.requestedMinutes!=null) q.requestedMinutes=options.requestedMinutes;
  if(options.rawText) q.dateRawText=options.rawText;

  if(q.adults===undefined&&q.children===undefined)return null;
  if((q.children||0)>0 && (!q.ages || q.ages.length<(q.children||0))) {
    return { pending:q, missingAges:true, total:null, lines:[], rule:null, dateKey:null };
  }

  const normalDefault=ticketPriceByLabel(c,/entrada normal/,6.5);
  const reduced=ticketPriceByLabel(c,/estudiant|pension|menores de 7/,5);
  const audience=ticketPriceByLabel(c,/dia del espectador/,5);
  const matinee=ticketPriceByLabel(c,/matinal domingo/,5);
  const dateKey=q.dateKeys?.length===1?q.dateKeys[0]:null;
  const rule=ticketDayPricingRule(dateKey,q.requestedMinutes,q.dateRawText||rawText);
  const normal=rule.kind==='audience'?audience:rule.kind==='matinee'?matinee:normalDefault;

  const adults=q.adults||0, children=q.children||0, discounted=Math.min(q.discountedAdults||0,adults);
  const normalAdults=adults-discounted;
  const ages=(q.ages||[]).slice(0,children);
  const childFree=ages.filter(age=>age<=3).length;
  const childReduced=ages.filter(age=>age>3&&age<7).length;
  const childNormal=children-childFree-childReduced;
  let total=0; const lines=[];
  if(normalAdults){const v=normalAdults*normal;total+=v;lines.push(`• ${normalAdults} adulto${normalAdults===1?'':'s'} × ${money(normal)} = ${money(v)}`);}
  if(discounted){const v=discounted*reduced;total+=v;lines.push(`• ${discounted} adulto${discounted===1?'':'s'} con tarifa reducida × ${money(reduced)} = ${money(v)}`);}
  if(childFree){lines.push(`• ${childFree} niño${childFree===1?'':'s'} de 3 años o menos × ${money(0)} = ${money(0)} (gratis)`);}
  if(childReduced){const v=childReduced*reduced;total+=v;lines.push(`• ${childReduced} menor${childReduced===1?'':'es'} de 7 × ${money(reduced)} = ${money(v)}`);}
  if(childNormal){const v=childNormal*normal;total+=v;lines.push(`• ${childNormal} niño${childNormal===1?'':'s'} de 7+ × ${money(normal)} = ${money(v)}`);}

  return { pending:null, missingAges:false, total, lines, rule, dateKey, quote:q, prices:{normal,reduced} };
}

export function ticketQuoteAnswer(rawText, previous = null, options = {}) {
  const data=calculateTicketQuote(rawText,previous,options);
  if(!data)return null;
  if(data.missingAges) {
    const q=data.pending;
    const known=q.discountedAdults?` Su entrada con tarifa reducida serían *${money(5)}* (enseñando el DNI si es pensionista).`:'';
    return { pending:q, data, text:`Me falta la edad de ${q.children===1?'ese niño':'los niños'} para calcularlo bien: con 3 años o menos no pagan y hasta los 7 pagan 5,00 €.${known} Puede responder solo con las edades, por ejemplo: “5” o “5 y 8”, y le doy el total.` };
  }
  const tariffLine=data.dateKey
    ? `\n📅 *Tarifa aplicada:* ${data.rule.reason}${data.rule.kind==='audience'?' · excepto festivos':''}.`
    : '\n📅 *Tarifa aplicada:* entrada normal (si me dices el día y la hora, aplico automáticamente Día del Espectador o matinal cuando corresponda).';
  return { pending:null, data, text:`🎟️ *Cálculo de entradas*\n${data.lines.join('\n')}\n\n*Total: ${money(data.total)}*${tariffLine}\nLas tarifas de estudiante/pensionista/menor de 7 se mantienen en 5,00 €.${familiaNumerosaNote(rawText)}` };
}

function parseComboSelections(rawText) {
  const t=normalizeText(rawText);
  const combos=cinemaConfig()?.combos||[];
  const selections=[];
  for(let n=1;n<=4;n++) {
    const combo=combos.find(item=>normalizeText(item.name).includes(`combo ${n}`));
    if(!combo)continue;
    let quantity=0;
    const patterns=[
      new RegExp(`\\b(\\d{1,2})\\s*(?:x\\s*)?combos?\\s*${n}\\b`),
      new RegExp(`\\bcombos?\\s*${n}\\s*(?:x|por)?\\s*(\\d{1,2})\\b`),
      new RegExp(`\\b(?:un|una)\\s+combo\\s*${n}\\b`),
      new RegExp(`\\bcombo\\s*${n}\\b`)
    ];
    const a=t.match(patterns[0])||t.match(patterns[1]);
    if(a) quantity=Number(a[1]);
    else if(patterns[2].test(t)||patterns[3].test(t)) quantity=1;
    if(quantity>0) selections.push({combo,quantity,total:Number(combo.price)*quantity});
  }
  return selections;
}

async function sendVisitPlan(to, rawText, {movie=null,dateQuery=null,requestedMinutes=null,timeMode=null,ctx={}}={}) {
  const quote=calculateTicketQuote(rawText,ctx.pendingQuote||null,{
    dateKeys:dateQuery?.dateKeys||[],
    dateLabel:dateQuery?.label||'',
    requestedMinutes,
    rawText
  });
  if(quote?.missingAges) {
    await updateConversationContext(to,{pendingQuote:quote.pending,lastTopic:'visit_plan',pendingVisitPlan:{rawText,movieKey:movie?.key||null,dateKeys:dateQuery?.dateKeys||[],dateLabel:dateQuery?.label||'',partOfDay:dateQuery?.partOfDay||null,requestedMinutes,timeMode}});
    return sendWhatsAppText(to,`Para cerrar el cálculo me falta la edad de ${quote.pending.children===1?'ese niño':'los niños'}. Puedes responder solo con la edad, por ejemplo “5” o “5 y 8”.`);
  }
  if(!quote) {
    return sendWhatsAppText(to,'Puedo montarte el plan completo, pero necesito saber cuántas personas sois. Por ejemplo: “2 adultos y un niño de 5”.');
  }

  const comboSelections=parseComboSelections(rawText);
  let popcornLine=null;
  if(!comboSelections.length && /\b(?:palomitas|cotufas)\b/.test(normalizeText(rawText))){
    const small=(products().popcorn||[])[0];
    if(small) popcornLine={label:small.label,price:Number(small.price)};
  }
  const barTotal=comboSelections.reduce((sum,row)=>sum+row.total,0)+(popcornLine?popcornLine.price:0);
  const grandTotal=quote.total+barTotal;
  const keys=dateQuery?.dateKeys?.length?dateQuery.dateKeys:[canaryDateKey(Date.now())];
  let session=null;
  if(movie) {
    if(requestedMinutes!=null) {
      const match=findMatchingSession(movie,requestedMinutes,{...(dateQuery||{}),dateKeys:keys},dateQuery?.partOfDay||null,timeMode);
      session=match?.session||null;
    }
    if(!session) session=sessionsForMovie(movie.key,{futureOnly:true}).find(s=>keys.includes(canaryDateKey(s.startAt)))||null;
  }

  const lines=['🧭 *Plan de visita*'];
  if(movie) lines.push(`🎬 ${movie.title}`);
  if(session) lines.push(`📅 ${shortDate(session.startAt)} · ${shortTime(session.startAt)}${session.room?` · Sala ${session.room}`:''}`);
  else if(dateQuery?.label) lines.push(`📅 ${dateQuery.label}`);
  lines.push(`🎟️ Entradas: *${money(quote.total)}*`);
  for(const row of comboSelections) lines.push(`🍿 ${row.quantity} × ${row.combo.name}: *${money(row.total)}*`);
  if(popcornLine) lines.push(`🍿 ${popcornLine.label} (para compartir): *${money(popcornLine.price)}*`);
  if(comboSelections.length||popcornLine) lines.push(`💶 Total estimado: *${money(grandTotal)}*`);
  else lines.push(`💶 Total entradas: *${money(grandTotal)}*`);
  lines.push(`\n${quote.rule?.reason||'Entrada normal'}.`);
  if(!comboSelections.length&&!popcornLine) lines.push('Si me dice “+ Combo 1”, “2 Combo 3”, etc., también le calculo el bar.');
  if(popcornLine) lines.push('Si quiere otro tamaño de palomitas o un combo, dígame cuál y se lo recalculo.');

  await updateConversationContext(to,{pendingQuote:null,pendingVisitPlan:null,lastTopic:'visit_plan',lastMovieKey:movie?.key||ctx.lastMovieKey||null});
  const buttons=[];
  if(session && whatsappSessionSaleState(session).online) buttons.push({id:`session:${session.id}`,title:'🎟️ Comprar entrada'});
  if(movie) buttons.push({id:`movie:${movie.key}`,title:'🎬 Ver sesiones'});
  buttons.push({id:'menu:prices',title:'💶 Ver precios'});
  return sendWhatsAppButtons(to,lines.join('\n'),buttons.slice(0,3));
}

function moviesMentionedExplicitly(rawText) {
  const t=normalizeText(rawText);
  return (cinemaLive().movies||[]).filter(movie=>{
    const title=normalizeText(movie.title);
    return title.length>=4 && t.includes(title);
  });
}

async function sendMovieComparison(to, rawText, dateQuery=null) {
  const t=normalizeText(rawText);
  const keys=dateQuery?.dateKeys?.length?dateQuery.dateKeys:[canaryDateKey(Date.now())];
  let candidates=moviesMentionedExplicitly(rawText);
  if(candidates.length<2) {
    candidates=(cinemaLive().movies||[]).filter(movie=>sessionsForMovie(movie.key,{futureOnly:true}).some(s=>keys.includes(canaryDateKey(s.startAt))));
  }
  if(!candidates.length)return sendWhatsAppText(to,'No tengo suficientes películas con sesiones verificadas para hacer esa comparación ahora mismo.');

  if(/dura menos|mas corta|más corta/.test(t)) {
    const rows=candidates.map(movie=>({movie,minutes:durationMinutes(movie)})).filter(x=>x.minutes).sort((a,b)=>a.minutes-b.minutes).slice(0,5);
    if(!rows.length)return sendWhatsAppText(to,'No tengo duraciones verificadas suficientes para compararlas.');
    return sendWhatsAppText(to,`⏱️ *De menor a mayor duración*\n${rows.map((x,i)=>`${i+1}. ${x.movie.title} · ${x.minutes} min`).join('\n')}`);
  }

  if(/termina antes|acaba antes/.test(t)) {
    const rows=[];
    for(const movie of candidates) {
      const mins=durationMinutes(movie); if(!mins)continue;
      const ss=sessionsForMovie(movie.key,{futureOnly:true}).filter(s=>keys.includes(canaryDateKey(s.startAt)));
      for(const session of ss) rows.push({movie,session,end:new Date(session.startAt).getTime()+mins*60_000});
    }
    rows.sort((a,b)=>a.end-b.end);
    if(!rows.length)return sendWhatsAppText(to,'No tengo suficientes sesiones y duraciones verificadas para calcular cuál termina antes.');
    const top=rows.slice(0,5);
    return sendWhatsAppText(to,`🕒 *Las que terminan antes*\n${top.map((x,i)=>`${i+1}. ${x.movie.title} · ${shortTime(x.session.startAt)} → ${shortTime(x.end)} aprox.`).join('\n')}\n\nLa hora de fin es una estimación de la película; sume unos 15 min de anuncios previos para calcular la salida real.`);
  }
  return sendWhatsAppText(to,'Puedo comparar por duración o por hora aproximada de finalización. Por ejemplo: “¿cuál dura menos?” o “¿cuál termina antes hoy?”.');
}

function birthdayDateText(plan = {}) {
  const key = Array.isArray(plan.dateKeys) ? plan.dateKeys[0] : null;
  if (!key) return '';
  return shortDate(`${key}T12:00:00Z`);
}


/**
 * Cumpleaños = captación de clientes.
 *
 * La cartelera de Kinetike cubre 1-2 semanas y los cumpleaños se preguntan
 * antes. Si la fecha aún no tiene cartelera NO cerramos con un "todavía no
 * sabemos": ofrecemos aviso, lo guardamos y, cuando Kinetike publique ese
 * día, el bot escribe al cliente proponiéndole primero las infantiles.
 */
function birthdayMovieEntriesForDate(targetKey) {
  const daySessions = (cinemaLive().sessions || [])
    .filter(session => canaryDateKey(session.startAt) === targetKey)
    .sort((a, b) => new Date(a.startAt) - new Date(b.startAt));
  const byMovie = new Map();
  for (const session of daySessions) {
    const movie = cinemaLive().movies.find(item => item.key === session.movieKey);
    if (!movie) continue;
    if (!byMovie.has(movie.key)) byMovie.set(movie.key, { movie, sessions: [] });
    byMovie.get(movie.key).sessions.push(session);
  }
  return rankBirthdayMovieEntries([...byMovie.values()]);
}

async function sendBirthdayMovieProposal(to, plan, entries, { intro = '', extra = '' } = {}) {
  const groupSize = birthdayGroupSize(plan);
  const kidEntries = entries.filter(entry => isBirthdayKidFriendly(entry.movie));
  const otherEntries = entries.filter(entry => !isBirthdayKidFriendly(entry.movie));
  const toRow = ({ movie: item, sessions }) => ({
    id: `movie:${item.key}`,
    title: item.title,
    description: [
      item.ageRating || '',
      sessions.slice(0, 3).map(session => {
        const availability = sessionAvailabilityLabel(session, { groupSize, compact: true });
        return availability ? `${shortTime(session.startAt)} · ${availability}` : shortTime(session.startAt);
      }).join(' · ')
    ].filter(Boolean).join(' · ').slice(0, 72) || 'Ver sesiones'
  });
  const sections = [];
  if (kidEntries.length) sections.push({ title: '🧒 Infantiles/familiares', rows: kidEntries.slice(0, 10).map(toRow) });
  if (otherEntries.length && sections.reduce((sum, section) => sum + section.rows.length, 0) < 10) {
    sections.push({ title: 'Otras películas', rows: otherEntries.map(toRow) });
  }
  const shownKeys = sections.flatMap(section => section.rows.map(row => row.id.replace(/^movie:/, '')));
  const nextPlan = { ...plan, active: true, awaitingMovieSelection: true };
  await updateConversationContext(to, {
    birthdayPlan: nextPlan,
    lastTopic: 'birthdays',
    lastMovieOptions: shownKeys,
    dateKeys: plan.dateKeys || [],
    dateLabel: plan.dateLabel || ''
  });
  const group = Number.isFinite(plan.children)
    ? ` Ya tengo apuntados *${plan.children} niños*${Number.isFinite(plan.adults) && plan.adults > 0 ? ` y *${plan.adults} adultos*` : ''}.`
    : '';
  const kidNote = kidEntries.length
    ? ' Te pongo primero las infantiles/familiares, que es lo que suele encajar en un cumpleaños.'
    : ' Ese día no me sale ninguna infantil/familiar en cartelera, así que le enseño lo que hay.';
  return sendWhatsAppList(to, {
    header: '🎂 Películas para el cumpleaños',
    body: `${intro || `Para el *${birthdayDateText(plan)}* ya hay cartelera publicada.`}${group}${kidNote}${extra ? `\n\n${extra}` : ''}\n\nElige una y te miro sesiones y disponibilidad para el grupo.`,
    button: 'Elegir película',
    sections
  });
}

function birthdayWatches() {
  return getStore().whatsapp?.birthdayWatches || [];
}

async function notifyStaffBirthdayLead(text) {
  try {
    const guild = discordClient?.guilds?.cache?.get(config.guildId);
    const log = guild?.channels?.cache?.find(channel => channel.name === NAMES.channels.ticketlog && channel.isTextBased());
    if (log) await log.send({ content: text, allowedMentions: { parse: [] } });
  } catch (error) {
    safeLogError('[BIRTHDAY LEAD STAFF]', error);
  }
}

async function createBirthdayWatch(to, plan, name = '') {
  const watch = {
    id: `bw-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    phone: String(to),
    name: name || getStore().whatsapp?.contacts?.[to]?.name || '',
    dateKey: plan.dateKeys?.[0] || null,
    dateLabel: plan.dateLabel || '',
    children: Number.isFinite(plan.children) ? plan.children : null,
    adults: Number.isFinite(plan.adults) ? plan.adults : null,
    pack: Number.isFinite(plan.pack) ? plan.pack : null,
    movieKey: plan.movieKey || null,
    movieTitle: plan.movieTitle || null,
    status: 'waiting',
    createdAt: new Date().toISOString(),
    notifiedAt: null
  };
  if (!watch.dateKey) return null;
  let created = watch;
  await mutate(state => {
    state.whatsapp ||= { processedMessageIds: [], contacts: {}, followers: {} };
    state.whatsapp.birthdayWatches ||= [];
    const key = birthdayWatchKey(watch);
    const existing = state.whatsapp.birthdayWatches.find(item => item.status === 'waiting' && birthdayWatchKey(item) === key);
    if (existing) {
      Object.assign(existing, { ...watch, id: existing.id, createdAt: existing.createdAt });
      created = existing;
    } else {
      state.whatsapp.birthdayWatches.push(watch);
    }
    // No dejar crecer el estado sin límite: fuera avisos cerrados antiguos.
    state.whatsapp.birthdayWatches = state.whatsapp.birthdayWatches
      .filter(item => item.status === 'waiting' || Date.now() - new Date(item.notifiedAt || item.createdAt).getTime() < 90 * 86400000)
      .slice(-200);
  });
  return created;
}

async function cancelBirthdayWatches(to) {
  let cancelled = 0;
  await mutate(state => {
    for (const watch of state.whatsapp?.birthdayWatches || []) {
      if (watch.phone === String(to) && watch.status === 'waiting') {
        watch.status = 'cancelled';
        watch.notifiedAt = new Date().toISOString();
        cancelled++;
      }
    }
  });
  return cancelled;
}

async function offerBirthdayWatch(to, plan, { movieSpecific = false } = {}) {
  const date = birthdayDateText(plan);
  const saved = [
    Number.isFinite(plan.children) ? `${plan.children} niños` : '',
    Number.isFinite(plan.adults) && plan.adults > 0 ? `${plan.adults} adultos` : '',
    Number.isFinite(plan.pack) ? `opción ${plan.pack}` : ''
  ].filter(Boolean).join(' · ');
  const body = movieSpecific
    ? `Todavía no tenemos cargados los horarios de *${plan.movieTitle}* para el *${date}*. La cartelera suele publicarse 1-2 semanas antes.\n\nNo se preocupe: pulse *Infórmeme* y en cuanto Kinetike publique ese día le escribo yo con las sesiones para que elija. Su cumpleaños queda apuntado${saved ? ` (${saved})` : ''}, no tiene que volver a preguntar.`
    : `Todavía no tenemos publicada la cartelera del *${date}*. Suele salir 1-2 semanas antes, y para cumpleaños normalmente encaja una peli infantil/familiar.\n\nPulse *Infórmeme* y en cuanto Kinetike publique ese día le escribo yo proponiéndole las películas infantiles de esa fecha para que elija. Su cumpleaños queda apuntado${saved ? ` (${saved})` : ''}, no tiene que estar pendiente.`;
  return sendWhatsAppButtons(to, body, [
    { id: 'birthday:watch', title: '🔔 Infórmeme' },
    { id: 'human:request', title: '👤 Hablar con personal' }
  ], { footer: '' });
}

async function confirmBirthdayWatch(to, plan, name = '') {
  const watch = await createBirthdayWatch(to, plan, name);
  if (!watch) return sendWhatsAppText(to, '¿Para qué fecha sería el cumpleaños? En cuanto me la diga le dejo el aviso puesto.');
  const date = birthdayDateText(plan);
  const summary = birthdayHandoffSummary({ ...plan, dateKeys: [watch.dateKey] }, cinemaConfig());
  await notifyStaffBirthdayLead(
    `🎂 **Lead de cumpleaños capturado (WhatsApp)**\n${summary}\nFecha: ${watch.dateKey}${watch.movieTitle ? ` · Película deseada: ${watch.movieTitle}` : ' · Sin película aún (se le propondrán infantiles al publicarse la cartelera)'}\nCliente: ${watch.name || 'sin nombre'} · ${formatWhatsAppPhone(to)}\nEl bot le avisará en cuanto Kinetike publique ese día.`
  );
  return sendWhatsAppButtons(to,
    `✅ *Aviso puesto.* En cuanto Kinetike publique la cartelera del *${date}* le escribo por aquí${watch.movieTitle ? ` con las sesiones de *${watch.movieTitle}*` : ' proponiéndole las películas infantiles/familiares de ese día'} para que elijas y cerremos el cumpleaños.\n\nQueda apuntado: ${summary}. Si cambia la fecha o el número de niños, dígame y lo actualizo.`,
    [{ id: 'birthday:unwatch', title: '🔕 Cancelar aviso' }],
    { footer: '' });
}

/**
 * Revisa los avisos de cumpleaños tras cada refresco de cartelera.
 * Dentro de la ventana de 24h de WhatsApp se envía la propuesta directa;
 * fuera, Meta exige plantilla, así que se guarda como aviso pendiente y
 * se avisa al personal en Discord para que pueda contactar si quiere.
 */
export async function checkBirthdayWatches({ now = Date.now() } = {}) {
  if (!config.whatsappEnabled) return { checked: 0, notified: 0, expired: 0 };
  const waiting = birthdayWatches().filter(watch => watch.status === 'waiting');
  if (!waiting.length) return { checked: 0, notified: 0, expired: 0 };
  const live = cinemaLive();
  const todayKey = canaryDateKey(now);
  let notified = 0;
  let expired = 0;

  for (const watch of waiting) {
    const result = evaluateBirthdayWatch(watch, live, { todayKey, dateKeyFor: canaryDateKey });
    if (result.state === 'expired') {
      expired++;
      await mutate(state => {
        const row = (state.whatsapp?.birthdayWatches || []).find(item => item.id === watch.id);
        if (row) { row.status = 'expired'; row.notifiedAt = new Date(now).toISOString(); }
      });
      continue;
    }
    if (result.state !== 'ready') continue;

    const plan = {
      active: true,
      children: watch.children ?? undefined,
      adults: watch.adults ?? undefined,
      pack: watch.pack ?? undefined,
      dateKeys: [watch.dateKey],
      dateLabel: watch.dateLabel || '',
      movieKey: watch.movieKey || undefined,
      movieTitle: watch.movieTitle || undefined,
      awaitingMovieSelection: true
    };
    const dateText = birthdayDateText(plan);
    const titles = result.entries.slice(0, 5).map(entry => `• *${entry.movie.title}*${entry.movie.ageRating ? ` (${entry.movie.ageRating})` : ''} · ${entry.sessions.slice(0, 3).map(session => shortTime(session.startAt)).join(' · ')}`).join('\n');
    const contact = getStore().whatsapp?.contacts?.[watch.phone] || {};
    const lastInbound = contact.lastInboundAt ? new Date(contact.lastInboundAt).getTime() : 0;
    const inside24h = lastInbound && (now - lastInbound) < 24 * 60 * 60 * 1000;
    let delivered = false;

    if (inside24h) {
      delivered = await sendBirthdayMovieProposal(watch.phone, plan, result.entries, {
        intro: `🎂 ¡Ya tenemos cartelera para el *${dateText}*! Como me pediste, te propongo las películas de ese día para el cumpleaños.`
      }).then(() => true).catch(error => { safeLogError('[BIRTHDAY WATCH SEND]', error); return false; });
    }
    if (!delivered) {
      // Fuera de la ventana de 24h: aviso pendiente + el personal lo ve en Discord.
      await updateConversationContext(watch.phone, {
        birthdayPlan: plan,
        lastTopic: 'birthdays',
        lastMovieOptions: result.entries.slice(0, 10).map(entry => entry.movie.key),
        dateKeys: plan.dateKeys,
        dateLabel: plan.dateLabel
      }).catch(() => {});
      await mutate(state => {
        state.whatsapp ||= { processedMessageIds: [], contacts: {}, followers: {} };
        state.whatsapp.contacts ||= {};
        state.whatsapp.contacts[watch.phone] ||= {};
        state.whatsapp.contacts[watch.phone].pendingAlerts ||= [];
        state.whatsapp.contacts[watch.phone].pendingAlerts.push({
          key: `birthday:${watch.id}`,
          title: 'Cumpleaños',
          body: `🎂 *Ya hay cartelera para tu cumpleaños del ${dateText}:*\n${titles}\n\nEscríbeme *cumpleaños* y te las muestro para elegir película y cerrar la reserva.`,
          at: new Date(now).toISOString()
        });
        state.whatsapp.contacts[watch.phone].pendingAlerts = state.whatsapp.contacts[watch.phone].pendingAlerts.slice(-10);
      });
      await notifyStaffBirthdayLead(
        `🎂 **Cartelera publicada para un lead de cumpleaños**\nFecha: ${watch.dateKey} · Cliente: ${watch.name || 'sin nombre'} · ${formatWhatsAppPhone(watch.phone)}\nPelículas propuestas:\n${titles}\nEstaba fuera de la ventana de 24h de WhatsApp: el aviso queda pendiente para cuando escriba. Si queréis, podéis contactarle vosotros antes de que se enfríe.`
      );
    }

    notified++;
    await mutate(state => {
      const row = (state.whatsapp?.birthdayWatches || []).find(item => item.id === watch.id);
      if (row) { row.status = delivered ? 'notified' : 'notified_pending'; row.notifiedAt = new Date(now).toISOString(); }
    });
  }
  return { checked: waiting.length, notified, expired };
}

function birthdayPlanAck(plan = {}) {
  const bits = [];
  if (Number.isFinite(plan.children)) bits.push(`${plan.children} niño${plan.children === 1 ? '' : 's'}`);
  if (Number.isFinite(plan.adults) && plan.adults > 0) bits.push(`${plan.adults} adulto${plan.adults === 1 ? '' : 's'}`);
  if (plan.movieTitle) bits.push(plan.movieTitle);
  const date = birthdayDateText(plan);
  if (date) bits.push(date);
  return bits.length ? `Anotado: ${bits.join(' · ')}.` : '';
}

function birthdayPackName(plan = {}) {
  if (!Number.isFinite(plan.pack)) return '';
  const pack = (cinemaConfig()?.birthdays || [])[Number(plan.pack) - 1];
  return pack?.name || `Opción ${plan.pack}`;
}

async function sendBirthdayConversation(to, rawText, {
  ctx = {},
  movie = null,
  dateQuery = null,
  requestedMinutes = null
} = {}) {
  const c = cinemaConfig();
  const people = parsePeopleQuote(rawText);
  const bareNumberMatch = String(rawText || '').trim().match(/^(\d{1,3})$/);
  const bareNumber = bareNumberMatch ? Number(bareNumberMatch[1]) : null;

  const earlyKinds = birthdayQuestionKinds(rawText);
  // Preguntas laterales (tarta, alergia, decoración, señal) no deben
  // reinterpretarse como datos del plan: "una niña es celíaca" no son 1 niño.
  const sideQuestion = earlyKinds.some(k=>['cake','decoration','allergy','deposit','how_to_book'].includes(k))
    && !/\b(?:somos|serian|serían|en total|al final vienen|vienen solo)\b/.test(normalizeText(rawText));
  let children = sideQuestion ? undefined : (parseBirthdayChildren(rawText) ?? people.children);
  let pack = sideQuestion ? undefined : birthdayPackNumber(rawText);

  // Una respuesta "34" dentro de un cumpleaños no es una película ni un estreno.
  // Primero completa el número de niños; si ya lo sabemos, 1/2/3 puede elegir pack.
  if (Number.isFinite(bareNumber) && ctx?.birthdayPlan?.active) {
    if (!Number.isFinite(ctx.birthdayPlan.children)) children = bareNumber;
    // Si ya sabemos cuántos niños son, 1/2/3 siempre significa elegir o CAMBIAR pack.
    // Antes solo funcionaba si todavía no había pack y por eso “2” seguía dejando el Pack 3.
    else if (bareNumber >= 1 && bareNumber <= 3) pack = bareNumber;
  }

  const adults = sideQuestion ? undefined : people.adults;
  const explicitDate = dateQuery?.dateKeys?.length ? dateQuery : null;

  let plan = mergeBirthdayPlan(ctx.birthdayPlan || {}, {
    children,
    adults,
    pack,
    dateKeys: explicitDate?.dateKeys,
    dateLabel: explicitDate?.label,
    movieKey: movie?.key,
    movieTitle: movie?.title,
    requestedMinutes
  });

  // Si el mensaje no contiene fecha/película, conservamos lo ya hablado.
  if (!plan.movieKey && ctx.birthdayPlan?.movieKey) {
    plan.movieKey = ctx.birthdayPlan.movieKey;
    plan.movieTitle = ctx.birthdayPlan.movieTitle;
  }
  if ((!plan.dateKeys || !plan.dateKeys.length) && ctx.birthdayPlan?.dateKeys?.length) {
    plan.dateKeys = [...ctx.birthdayPlan.dateKeys];
    plan.dateLabel = ctx.birthdayPlan.dateLabel || '';
  }

  const replyKind = birthdayReplyKind(rawText);
  const changedPlanData = Number.isFinite(children) || Number.isFinite(adults) || Number.isFinite(pack) || Boolean(movie?.key) || Boolean(explicitDate?.dateKeys?.length);
  if (changedPlanData) plan.awaitingHandoffConfirmation = false;
  if (birthdayPlanReady(plan)) plan.awaitingHandoffConfirmation = true;

  await updateConversationContext(to, {
    birthdayPlan: plan,
    lastTopic: 'birthdays',
    ...(plan.movieKey ? { lastMovieKey: plan.movieKey } : {}),
    ...(plan.dateKeys?.length ? { dateKeys: plan.dateKeys, dateLabel: plan.dateLabel || '' } : {})
  });

  const kinds = birthdayQuestionKinds(rawText);
  const kind = kinds[0];

  // Volvió tras el aviso de cartelera publicada: re-proponer películas,
  // no soltar la ficha genérica de packs.
  if (plan.awaitingMovieSelection && plan.dateKeys?.length && ['unknown', 'reservation'].includes(kind) && !movie?.key) {
    const entries = birthdayMovieEntriesForDate(plan.dateKeys[0]);
    const ready = plan.movieKey ? entries.filter(entry => entry.movie.key === plan.movieKey) : entries;
    if (ready.length) return sendBirthdayMovieProposal(to, plan, ready);
  }
  const direct = birthdayPolicyAnswer(kind, c);

  const multiPolicyKinds = kinds.filter(k => ['maximum','minimum','adults','playground','meal_timing','meal','venue','same_price_days','pickup','cake','decoration','allergy','deposit','how_to_book'].includes(k));
  if (multiPolicyKinds.includes('meal_timing') && multiPolicyKinds.includes('meal')) {
    multiPolicyKinds.splice(multiPolicyKinds.indexOf('meal'),1);
  }
  if (multiPolicyKinds.length > 1) {
    const answers = [];
    for (const policyKind of multiPolicyKinds) {
      const answer = birthdayPolicyAnswer(policyKind, c);
      if (answer && !answers.includes(answer)) answers.push(answer);
    }
    const body = answers.join('\n\n');
    if (multiPolicyKinds.some(k=>['pickup','allergy','decoration'].includes(k))) {
      return sendWhatsAppButtons(to, body, [{ id:'human:request', title:'👤 Preguntar al personal' }], { footer:'' });
    }
    return sendWhatsAppText(to, body);
  }

  if (kind === 'pack_options') {
    return sendWhatsAppText(to, birthdayPackOptionsText(plan, c));
  }

  if (kind === 'pack_contents') {
    const packNumber = Number(pack || plan.pack || 0);
    const row = (c?.birthdays || [])[packNumber - 1];
    if (row) {
      const combo1 = (c?.combos || []).find(item => normalizeText(item.name).includes('combo 1'));
      const detailedItems = (row.items || []).map(item =>
        normalizeText(item) === 'combo 1' && combo1?.items?.length
          ? `Combo 1 (${combo1.items.join(' + ')})`
          : item
      );
      let body = `La opción ${packNumber} cuesta *${money(row.pricePerChild)} por niño* e incluye: ${detailedItems.join(', ')}.`;
      if (packNumber === 3) body += '\n\nLa merienda es después de la película, en el bar/cafetería junto al cine.';
      return sendWhatsAppText(to, body);
    }
    return sendWhatsAppText(to, birthdayOverviewText(c));
  }

  if (direct && kind !== 'pricing') {
    if (['pickup','allergy','decoration'].includes(kind)) {
      return sendWhatsAppButtons(to, direct, [
        { id: 'human:request', title: '👤 Preguntar al personal' }
      ], { footer: '' });
    }
    return sendWhatsAppText(to, direct);
  }

  if (kind === 'watch_request') {
    if (!plan.dateKeys?.length) {
      plan.watchRequested = true;
      await updateConversationContext(to, { birthdayPlan: plan, lastTopic: 'birthdays' });
      return sendWhatsAppText(to, 'Claro que sí. ¿Para qué fecha sería el cumpleaños? Le dejo el aviso puesto y en cuanto Kinetike publique la cartelera de ese día le escribo yo proponiéndole las películas infantiles.');
    }
    // Si ya hay cartelera ese día, no hace falta aviso: proponemos ya.
    const entries = birthdayMovieEntriesForDate(plan.dateKeys[0]);
    const ready = plan.movieKey
      ? entries.filter(entry => entry.movie.key === plan.movieKey)
      : entries;
    if (ready.length && (plan.movieKey || ready.some(entry => isBirthdayKidFriendly(entry.movie)))) {
      return sendBirthdayMovieProposal(to, plan, ready);
    }
    return confirmBirthdayWatch(to, plan);
  }

  if (kind === 'movies_for_date') {
    if (!plan.dateKeys?.length) {
      return sendWhatsAppText(to, '¿Para qué fecha quiere mirar las películas del cumpleaños?');
    }

    const entries = birthdayMovieEntriesForDate(plan.dateKeys[0]);
    if (entries.length) {
      // Una misma frase puede pedir cartelera + precios. No obligamos al cliente
      // a volver a preguntar: conservamos ambas intenciones en el mismo turno.
      let extra = '';
      if (kinds.includes('pricing')) {
        const packs = (c?.birthdays || []).slice(0, 3).map((row, index) => {
          const price = Number(row?.pricePerChild);
          const total = Number.isFinite(plan.children) && Number.isFinite(price) ? ` · ${money(price * plan.children)} total` : '';
          return `${index + 1}) ${money(price)}/niño${total}`;
        }).join(' · ');
        if (packs) extra = `*Opciones de cumpleaños:* ${packs}.`;
        if (Number.isFinite(plan.adults) && plan.adults > 0) extra += ` Los ${plan.adults} adultos van aparte del pack infantil.`;
      }
      return sendBirthdayMovieProposal(to, plan, entries, { extra });
    }

    // Sin cartelera para esa fecha: captar el lead con aviso, no perderlo.
    if (plan.dateKeys[0] >= canaryDateKey(Date.now())) {
      return offerBirthdayWatch(to, plan);
    }
    return sendWhatsAppText(to, `Esa fecha ya ha pasado. Si quiere, dígame otra fecha y te miro las películas del cumpleaños.`);
  }

  if (kind === 'schedule') {
    if (!plan.movieKey) {
      return sendWhatsAppText(to, 'Claro. ¿Qué película les gustaría ver?');
    }
    if (!plan.dateKeys?.length) {
      return sendWhatsAppText(to, `¿Para qué fecha sería el cumpleaños de *${plan.movieTitle || 'esa película'}*?`);
    }

    const targetKey = plan.dateKeys[0];
    const sessions = sessionsForMovie(plan.movieKey, { futureOnly: false })
      .filter(session => canaryDateKey(session.startAt) === targetKey)
      .sort((a, b) => new Date(a.startAt) - new Date(b.startAt));

    if (sessions.length) {
      const groupSize=birthdayGroupSize(plan);
      const sessionLines=sessions.map(session=>{
        const availability=sessionAvailabilityLabel(session,{groupSize});
        return `• *${shortTime(session.startAt)}*${session.room?` · Sala ${session.room}`:''}${availability?` · ${availability}`:''}`;
      });
      let body = `Para *${plan.movieTitle}* el *${birthdayDateText(plan)}* tengo estas sesiones verificadas:\n${sessionLines.join('\n')}`;
      if (groupSize && sessions.some(session=>sessionAvailableSeats(session)!=null)) {
        body += '\n\nEl contador de butacas es informativo y puede cambiar hasta que el personal confirme el cumpleaños.';
      }
      if (Number(plan.pack) === 3) {
        body += '\n\nLa merienda sería después de la película.';
      }
      return sendWhatsAppText(to, body);
    }

    if (targetKey >= canaryDateKey(Date.now())) {
      // Aún sin sesiones de esa peli ese día: aviso automático en vez de
      // mandar al cliente a esperar o a hablar con personal sin necesidad.
      return offerBirthdayWatch(to, plan, { movieSpecific: true });
    }
    return sendWhatsAppText(to, `Esa fecha ya ha pasado. Si quiere, dígame otra fecha y te miro las sesiones de *${plan.movieTitle}*.`);
  }

  if (kind === 'pricing') {
    if (Number.isFinite(plan.children)) {
      const quote = birthdayQuoteForPlan(plan, c);
      return sendWhatsAppText(
        to,
        `${quote}\n\nLos packs mantienen ese precio todos los días.`
      );
    }
    return sendWhatsAppText(to, birthdayOverviewText(c));
  }

  // Las confirmaciones cortas pertenecen al cumpleaños activo y no vuelven a
  // pasar por reconocimiento de títulos/películas.
  if (replyKind === 'affirm' || replyKind === 'correction') {
    const prompt = birthdayPlanPrompt(plan);
    if (prompt) return sendWhatsAppText(to, prompt);
    if (birthdayPlanReady(plan)) {
      const summary = birthdayHandoffSummary(plan, c);
      return sendWhatsAppText(to, `Perfecto. Tengo esto apuntado:
${summary}

Para dejarlo reservado necesitamos que el personal confirme disponibilidad. Responda *sí* y les paso la solicitud.`);
    }
  }
  if (replyKind === 'decline' || replyKind === 'change') {
    plan.awaitingHandoffConfirmation = false;
    await updateConversationContext(to, { birthdayPlan: plan, lastTopic: 'birthdays' });
    return sendWhatsAppText(to, 'Sin problema. Dígame qué quiere cambiar: fecha, película, número de niños o la opción del cumpleaños.');
  }

  // Si acaba de dar datos del grupo, respondemos como una persona, no con una ficha.
  const gaveParty = Number.isFinite(children) || Number.isFinite(adults);
  const gaveMovie = Boolean(movie?.key);
  const gaveDate = Boolean(explicitDate?.dateKeys?.length);
  const gavePack = Number.isFinite(pack);

  if (gaveParty || gaveMovie || gaveDate || gavePack || kind === 'reservation') {
    const ack = birthdayPlanAck(plan);
    const prompt = birthdayPlanPrompt(plan);
    const extra = [];

    if (Number.isFinite(plan.children) && plan.children < BIRTHDAY_POLICY.minChildren) {
      extra.push(`Para cumpleaños el mínimo es de *${BIRTHDAY_POLICY.minChildren} niños*.`);
    }
    if (Number.isFinite(plan.adults) && plan.adults > 0) {
      extra.push('Los adultos se cobran aparte del pack infantil.');
    }
    if (Number.isFinite(plan.pack)) {
      const quote = birthdayQuoteForPlan(plan, c);
      if (quote && Number.isFinite(plan.children)) extra.push(quote);
      else extra.push(`Han elegido *${birthdayPackName(plan)}*.`);
    }

    if (!prompt && birthdayPlanReady(plan)) {
      const availability=birthdayAvailabilitySummary(plan);
      if(availability)extra.push(availability);
      extra.push('Para dejarlo reservado, el personal tiene que confirmar disponibilidad. Si le parece bien, responda *sí* y les paso la solicitud.');
    }
    const missingMovieFutureDate = !plan.movieKey && plan.dateKeys?.length
      && plan.dateKeys[0] >= canaryDateKey(Date.now())
      && !birthdayMovieEntriesForDate(plan.dateKeys[0]).length;
    if (missingMovieFutureDate && (gaveDate || gaveParty || kind === 'reservation')) {
      const head = [ack, ...extra].filter(Boolean).join('\n\n');
      if (head) await sendWhatsAppText(to, head);
      if (plan.watchRequested) return confirmBirthdayWatch(to, plan);
      return offerBirthdayWatch(to, plan);
    }
    const pieces = [ack, ...extra, prompt].filter(Boolean);
    if (pieces.length) return sendWhatsAppText(to, pieces.join('\n\n'));
  }

  // Entrada genérica en modo cumpleaños.
  return sendWhatsAppText(to, birthdayOverviewText(c));
}


/**
 * "¿Hoy el cine está abierto?" se responde a la pregunta, no con la
 * cartelera entera: sí/no según sesiones reales de Kinetike, primera y
 * última sesión, y siguiente paso.
 */
async function sendOpeningAnswer(to, dateQuery = null) {
  const live = await ensureFreshCinema();
  const todayKey = canaryDateKey(Date.now());
  const targetKey = dateQuery?.dateKeys?.[0] || todayKey;
  const isToday = targetKey === todayKey;
  const dayLabel = isToday ? 'hoy' : `el ${shortDate(`${targetKey}T12:00:00Z`)}`;
  const sessions = (live.sessions || [])
    .filter(session => canaryDateKey(session.startAt) === targetKey)
    .sort((a, b) => new Date(a.startAt) - new Date(b.startAt));

  if (!sessions.length) {
    const loadedKeys = [...new Set((live.sessions || []).map(session => canaryDateKey(session.startAt)))].sort();
    const beyondLoaded = loadedKeys.length && targetKey > loadedKeys[loadedKeys.length - 1];
    const body = beyondLoaded
      ? `🕒 Todavía no tenemos publicada la cartelera de ${dayLabel}; suele salir 1-2 semanas antes. Si me dice qué peli te interesa, te aviso en cuanto aparezca.`
      : `🕒 Para ${dayLabel} no me aparece ninguna sesión publicada en la cartelera. Puede ser un día sin sesiones o un cambio de última hora; si quiere, se lo confirma el personal.`;
    return sendWhatsAppButtons(to, body, [
      { id: 'menu:showtimes', title: '🎞️ Ver cartelera' },
      { id: 'human:request', title: '👤 Hablar con personal' }
    ], { footer: '' });
  }

  const boxOffice = cinemaConfig()?.business?.boxOffice || {};
  const targetWeekday = new Date(`${targetKey}T12:00:00Z`).getUTCDay();
  const boxOfficeLine = boxOffice.opens
    ? ` La taquilla abre a las *${targetWeekday === 0 ? (boxOffice.sundayOpens || boxOffice.opens) : boxOffice.opens}*.`
    : '';
  const now = Date.now();
  const upcoming = sessions.filter(session => new Date(session.startAt).getTime() > now);
  const first = sessions[0];
  const last = sessions[sessions.length - 1];
  let body;
  if (isToday && !upcoming.length) {
    body = `🕒 Hoy ya han empezado todas las sesiones; la última era a las *${shortTime(last.startAt)}*. Mañana volvemos con la cartelera habitual.`;
  } else if (isToday && new Date(first.startAt).getTime() > now) {
    body = `✅ Sí, hoy hay cine. La primera sesión es a las *${shortTime(first.startAt)}* y la última a las *${shortTime(last.startAt)}* (${sessions.length} sesiones en total).${boxOfficeLine}`;
  } else if (isToday) {
    body = `✅ Sí, estamos abiertos. Hoy quedan *${upcoming.length} sesiones* por empezar; la próxima es a las *${shortTime(upcoming[0].startAt)}* y la última a las *${shortTime(last.startAt)}*.${boxOfficeLine}`;
  } else {
    body = `✅ ${dayLabel} hay cine: ${sessions.length} sesiones, la primera a las *${shortTime(first.startAt)}* y la última a las *${shortTime(last.startAt)}*.${boxOfficeLine}`;
  }
  await updateConversationContext(to, { dateKeys: [targetKey], dateLabel: isToday ? 'hoy' : '', lastTopic: 'showtimes' });
  return sendWhatsAppButtons(to, body, [
    { id: 'menu:showtimes', title: '🎞️ Ver cartelera' },
    { id: 'menu:prices', title: '💶 Precios' }
  ], { footer: '' });
}

/**
 * Grupos y colegios: es de lo que más llega y lo coordina el encargado.
 * El bot no inventa precio de grupo: recoge el caso completo (centro,
 * fecha, nº, peli, mañana/VO), responde con lo que sí sabe (duración,
 * capacidad de salas) y pasa el lead estructurado al personal al instante,
 * en vez de que el cliente espere horas a una primera respuesta.
 */
async function sendGroupLead(to, name, rawText, { movie = null, dateQuery = null, confidence = null } = {}) {
  const t = normalizeText(rawText);
  const groupCounts = parseGroupCounts(rawText);
  const isCompany = /\b(?:empresa|sala entera|alquiler|alquilar|evento privado|corporativ\w*)\b/.test(t);
  const isSchool = /\b(?:alumnos|alumnas|colegio|instituto|escuela|profesor\w*|maestr\w*)\b/.test(t);
  const bareCount = Number(t.match(/\b(\d{2,3})\b/)?.[1]) || null;
  const count = groupCounts.total || (isCompany ? bareCount : null);
  const wantsMorning = /\b(?:manana|mañana|horario de manana|horario de mañana)\b/.test(t);
  const wantsVO = /\b(?:vo|vose|version original|versión original|en ingles|en inglés)\b/.test(t);
  const asksPrice = /\b(?:precio|cuanto|cuánto|cuesta|vale)\b/.test(t);
  const rooms = cinemaConfig()?.business?.rooms || {};
  const capacities = Object.values(rooms).map(Number).filter(Number.isFinite);
  const maxRoom = capacities.length ? Math.max(...capacities) : null;

  const known = [
    count ? (groupCounts.teachers ? `*${count} personas* (${groupCounts.students} alumnos + ${groupCounts.teachers} profesores)` : `*${count} personas*`) : '',
    dateQuery?.dateKeys?.length ? `fecha: *${shortDate(`${dateQuery.dateKeys[0]}T12:00:00Z`)}*` : '',
    movie ? `película: *${movie.title}*${movie.duration ? ` (${movie.duration})` : ''}` : '',
    wantsMorning ? 'en *horario de mañana*' : '',
    wantsVO ? 'en *versión original*' : ''
  ].filter(Boolean);

  const lines = [
    isCompany
      ? '👥 ¡Claro! El alquiler de sala para empresas lo coordina directamente el encargado del cine para confirmar sala, horario y presupuesto.'
      : '👥 ¡Claro! Los grupos y colegios los coordina directamente el encargado del cine para confirmar sala, horario y precio de grupo.',
    known.length ? `Le dejo la solicitud recogida: ${known.join(' · ')}.` : 'Le dejo la solicitud recogida.'
  ];
  if (count && maxRoom) {
    lines.push(count <= maxRoom
      ? `Nuestra sala más grande tiene *${maxRoom} butacas*, así que *caben todos en una sola sala* si hay disponibilidad ese día.`
      : `Ojo: nuestra sala más grande tiene *${maxRoom} butacas*, así que habría que repartir el grupo o buscar la mejor opción con el encargado.`);
  }
  if (movie?.duration) lines.push(`La película dura *${movie.duration}*, para que puedan calcular la salida; conviene estar en el cine unos 15-20 minutos antes de la sesión.`);
  if (wantsMorning) lines.push('Las sesiones de mañana para colegios se organizan a medida, no salen en la cartelera normal.');
  if (!movie && isSchool) lines.push('Para confirmarle duración y hora de llegada necesito saber *qué película y qué fecha* tienen en mente; déjelo escrito por aquí y se lo revisa el personal.');
  if (isCompany && !dateQuery?.dateKeys?.length) lines.push('¿Para *qué fecha* sería? Si es un jueves concreto, dígame cuál y se lo dejo recogido.');
  else if (isCompany && dateQuery?.dateKeys?.length && /\bun jueves\b|\bjueves\b/.test(t) && !/\b\d{1,2}[\/-]\d{1,2}\b|\bde (?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\b/.test(t)) lines.push(`¿Sería el *jueves ${shortDate(`${dateQuery.dateKeys[0]}T12:00:00Z`)}*? Confírmeme la fecha exacta por aquí para no reservar el día equivocado.`);
  if (wantsVO) lines.push('Eso sí: no ofrecemos versión original; todas nuestras películas son *en español*.');
  const groupsPolicy = cinemaConfig()?.business?.groups || {};
  if (groupsPolicy.pricePerPerson && isCompany) {
    lines.push(`La tarifa de *${groupsPolicy.pricePerPerson}€ por persona* que tengo confirmada es para grupos organizados/colegios; el *alquiler de la sala entera* puede tener otro presupuesto, así que se lo confirma el encargado sin que yo le prometa un precio cerrado.`);
  } else if (groupsPolicy.pricePerPerson) {
    const total = count ? ` Para *${count} personas* serían *${count * groupsPolicy.pricePerPerson}€* en total.` : '';
    lines.push(`El precio de grupo es *${groupsPolicy.pricePerPerson}€ por persona*${isSchool ? ' (los profesores también pagan, sin mínimo de personas)' : ' (sin mínimo de personas)'}.${total}`);
  }
  if (groupsPolicy.leadTimeDays) {
    const targetMs = dateQuery?.dateKeys?.[0] ? new Date(`${dateQuery.dateKeys[0]}T12:00:00Z`).getTime() : null;
    const daysAhead = targetMs ? Math.floor((targetMs - Date.now()) / 86400000) : null;
    lines.push(daysAhead !== null && daysAhead < groupsPolicy.leadTimeDays
      ? `⚠️ Normalmente lo pedimos con al menos *${groupsPolicy.leadTimeDays} días* de antelación; como la fecha está cerca, lo paso como urgente para ver si aún encaja.`
      : `Lo ideal es cerrarlo con al menos *${groupsPolicy.leadTimeDays} días* de antelación.`);
  }

  const groupsContact = cinemaConfig()?.business?.groupsContact || {};
  const isBigCase = count && count >= (groupsPolicy.bigCaseThreshold || 40);
  if (groupsContact.phone && isBigCase) {
    lines.push(`Como es un grupo grande, puede hablar directamente con *${groupsContact.name || 'el encargado'}* en el *${groupsContact.phone}*, o seguir por aquí y le atendemos en este mismo chat.`);
  }
  lines.push(isSchool
    ? 'Le paso ahora con el personal con todos estos datos para que no tenga que repetirlos. Si falta el centro, la fecha exacta o el número aproximado, déjelo escrito por aquí.'
    : 'Le paso ahora con el personal con todos estos datos para que no tenga que repetirlos. Si falta la fecha exacta o el número aproximado, déjelo escrito por aquí.');
  lines.push('⏳ Al pasarle con el personal, el bot queda *en espera* y no responde automáticamente; puede seguir escribiendo por aquí y, si quiere volver al asistente, pulse *Volver*.');

  await sendWhatsAppText(to, lines.join('\n\n'));
  const summary = [
    isCompany ? 'Solicitud de empresa/alquiler de sala' : 'Solicitud de grupo/colegio',
    count ? `${count} personas` : '',
    dateQuery?.dateKeys?.[0] || '',
    movie?.title || '',
    wantsMorning ? 'horario de mañana' : '',
    wantsVO ? 'VO' : '',
    asksPrice ? 'pide precio por persona' : ''
  ].filter(Boolean).join(' · ');
  return requestHumanHandoff(to, name, `${summary}\n\nMensaje original: ${rawText}`, { intent: 'groups', movie, confidence });
}

async function sendPremieres(to) {
  const live=await ensureFreshCinema(); const today=canaryDateKey(Date.now());
  const rows=[];
  for(const movie of live.movies||[]){
    const ss=sessionsForMovie(movie.key,{futureOnly:true});
    if(!ss.length)continue;
    const hasToday=ss.some(s=>canaryDateKey(s.startAt)===today);
    const first=ss[0];
    if(!hasToday && canaryDateKey(first.startAt)>today) rows.push({id:`movie:${movie.key}`,title:movie.title,description:`Desde ${shortDate(first.startAt)} · ${shortTime(first.startAt)}`});
  }
  if(!rows.length)return sendWhatsAppText(to,'🆕 Ahora mismo no aparece ningún próximo estreno con sesiones cargadas en la cartelera.');
  return sendWhatsAppList(to,{header:'🆕 Próximos estrenos',body:'Películas que todavía no tienen sesión hoy pero ya aparecen con próximas sesiones verificadas.',button:'Ver estrenos',sections:[{title:'Próximamente',rows:rows.slice(0,10)}]});
}

async function sendMoviePremiere(to, movie) {
  const live=await ensureFreshCinema();
  const now=Date.now();
  const today=canaryDateKey(now);
  const all=(live.sessions||[])
    .filter(s=>s.movieKey===movie.key)
    .sort((a,b)=>new Date(a.startAt)-new Date(b.startAt));
  const future=all.filter(s=>new Date(s.startAt).getTime()>now);

  if(!all.length) {
    const buttons=[
      ...(config.whatsappFollowEnabled?[{id:`follow:${movie.key}`,title:'🔔 Avisarme'}]:[]),
      {id:`trailer:${movie.key}`,title:'▶️ Tráiler'},
      {id:'menu:showtimes',title:'🎞️ Cartelera'}
    ].slice(0,3);
    return sendWhatsAppButtons(to,`🆕 *${movie.title}*\n\nTodavía no aparece una fecha de estreno confirmada en la cartelera de Zentral Center.${config.whatsappFollowEnabled?'\n\nPuede activar un aviso y le escribo cuando aparezcan sesiones.':''}`,buttons);
  }

  const first=all[0];
  const firstKey=canaryDateKey(first.startAt);
  const next=future[0]||null;
  if(firstKey>today) {
    const sameDay=all.filter(s=>canaryDateKey(s.startAt)===firstKey);
    return sendWhatsAppButtons(to,`🆕 *${movie.title}*\n\nLa primera sesión que tengo verificada en Zentral Center es:\n📅 ${shortDate(first.startAt)}\n🕒 ${shortTime(first.startAt)}${first.room?` · Sala ${first.room}`:''}\n\n${sameDay.length>1?`Ese día también: ${sameDay.slice(1,5).map(s=>shortTime(s.startAt)).join(' · ')}`:''}`.trim(),[
      {id:`movie:${movie.key}`,title:'🎟️ Ver sesiones'},
      {id:`trailer:${movie.key}`,title:'▶️ Tráiler'},
      ...(config.whatsappFollowEnabled?[{id:`follow:${movie.key}`,title:'🔔 Avisarme'}]:[])
    ].slice(0,3));
  }

  if(next) {
    return sendWhatsAppButtons(to,`🎬 *${movie.title}* ya está en cartelera.\n\nLa próxima sesión verificada es:\n📅 ${shortDate(next.startAt)} · 🕒 ${shortTime(next.startAt)}${next.room?` · Sala ${next.room}`:''}`,[
      {id:`session:${next.id}`,title:'🎟️ Comprar / sesión'},
      {id:`trailer:${movie.key}`,title:'▶️ Tráiler'},
      ...(config.whatsappFollowEnabled?[{id:`follow:${movie.key}`,title:'🔔 Avisarme'}]:[])
    ].slice(0,3));
  }

  return sendWhatsAppText(to,`🎬 *${movie.title}* aparece en cartelera, pero ahora mismo no veo ninguna sesión futura cargada.`);
}


function releaseSourceLabel(result) {
  if (!result) return '';
  if (result.scope === 'cinema' || result.source === 'zentral-web') return 'web de Zentral Center';
  return result.sourceName || 'fuente externa';
}

function releaseQuestionTitle(text, ctx = {}) {
  const previous = ctx.lastTopic === 'premieres' ? (ctx.releaseQueryTitle || '') : '';
  return extractReleaseTitle(text, { fallback: previous, allowBare: !previous && looksLikeBareMovieTitle(text) });
}

async function sendSelectedReleaseCandidate(to, option, ctx = {}) {
  const result=await resolveSelectedReleaseCandidate(option);
  await updateConversationContext(to,{
    ...(result.contextPatch||{}),
    lastMovieKey:null
  });
  return sendWhatsAppText(to,result.text);
}

async function sendSelectedMovieKnowledgeCandidate(to, option, pending, ctx = {}) {
  const localKey=pending?.meta?.localMovieKey || ctx?.knowledgeMovie?.localMovieKey || null;
  const localMovie=localKey ? cinemaLive().movies.find(item=>item.key===localKey) || null : null;
  const result=await resolveSelectedMovieKnowledgeCandidate(option,pending,{localMovie});
  await updateConversationContext(to,{
    ...(result.contextPatch||{}),
    ...(localMovie?{lastMovieKey:localMovie.key}:{}),
    pendingChoice:null
  });
  return sendWhatsAppLongText(to,result.text);
}

async function sendMovieKnowledgeQuestion(to, rawText, kinds, movie, ctx = {}) {
  const result=await resolveMovieKnowledge(rawText,{kinds,localMovie:movie||null,context:ctx});
  await updateConversationContext(to,{
    ...(result.contextPatch||{}),
    ...(movie?{lastMovieKey:movie.key}:{}),
  });
  return sendWhatsAppLongText(to,result.text);
}

async function sendExternalMoviePremiere(to, rawText, ctx = {}) {
  const title = releaseQuestionTitle(rawText, ctx);
  if (!title) return sendPremieres(to);

  await updateConversationContext(to, {
    lastTopic: 'premieres',
    releaseQueryTitle: title,
    lastMovieKey: null
  });

  const historical = historicalMovieMatch(title);
  if (historical?.movie?.lastSessionAt && new Date(historical.movie.lastSessionAt).getTime() < Date.now()) {
    const when = longCanaryDate(historical.movie.lastSessionAt);
    return sendWhatsAppText(to, `*${historical.movie.title}* ya pasó por Zentral Center. La última sesión que tengo registrada fue el *${when}*.`);
  }

  const result=await resolveReleaseConversation(title,{now:Date.now()});
  await updateConversationContext(to,{
    ...(result.contextPatch||{}),
    lastMovieKey:null
  });
  return sendWhatsAppText(to,result.text);
}

async function sendRecommendation(to, rawText, dateQuery) {
  const live=await ensureFreshCinema(); const t=normalizeText(rawText);
  const ctx=conversationContext(to);
  const dateKeys=dateQuery?.dateKeys?.length?dateQuery.dateKeys:[canaryDateKey(Date.now())];
  const genreSynonyms=[
    ['terror',['terror','miedo','horror','susto']],
    ['comedia',['comedia','reir','graciosa','divertida']],
    ['accion',['accion','adrenalina']],
    ['aventura',['aventura']],
    ['animacion',['animacion','dibujos','infantil','ninos']],
    ['familiar',['familiar','familia','ninos']],
    ['drama',['drama','llorar','emotiva']],
    ['romance',['romance','romantica','amor']],
    ['thriller',['thriller','suspense','suspenso','intriga']]
  ];
  // Negación: "nada de miedo" excluye terror, no lo busca.
  const negatedHorror=/\b(?:nada de|sin|no quiero|no nos gusta|evitar)\b[^.]{0,16}\b(?:miedo|terror|horror|susto)\b/.test(t);
  const wanted=negatedHorror ? null : (genreSynonyms.find(([,words])=>words.some(word=>t.includes(word)))?.[0] || null);
  const wantsShorter=/\b(?:mas corto|más corto|mas corta|más corta|algo corto|dura menos|que dure poco)\b/.test(t);
  const partOfDay=dateQuery?.partOfDay || (/esta noche|por la noche/.test(t)?'night':null);
  let candidates=(live.movies||[]).filter(movie=>sessionsForMovie(movie.key,{futureOnly:true}).some(s=>dateKeys.includes(canaryDateKey(s.startAt)) && minutesInPartOfDay(localMinutesOfDay(s.startAt),partOfDay)));
  if(/\b(?:otra|otro|no quiero esa|esa no|algo mas corto|algo más corto)\b/.test(t) && ctx.lastMovieKey) {
    const filtered=candidates.filter(movie=>movie.key!==ctx.lastMovieKey);
    if(filtered.length) candidates=filtered;
  }
  const wantedAlts={animacion:['animacion','infantil','familiar'],familiar:['familiar','animacion','infantil'],terror:['terror','horror'],comedia:['comedia']}[wanted]||(wanted?[wanted]:[]);
  if(wanted)candidates=candidates.filter(movie=>(movie.genres||[]).some(g=>wantedAlts.some(w=>normalizeText(g).includes(w))));
  if(negatedHorror)candidates=candidates.filter(movie=>!(movie.genres||[]).some(g=>/terror|horror/.test(normalizeText(g))));
  const nextSessionOf=movie=>sessionsForMovie(movie.key,{futureOnly:true})
    .filter(s=>dateKeys.includes(canaryDateKey(s.startAt)) && minutesInPartOfDay(localMinutesOfDay(s.startAt),partOfDay))
    .sort((a,b)=>new Date(a.startAt)-new Date(b.startAt))[0]||null;
  candidates.sort((a,b)=>{
    if(wantsShorter){
      const da=durationMinutes(a), db=durationMinutes(b);
      if(da&&db&&da!==db)return da-db;
      if(da&&!db)return -1; if(!da&&db)return 1;
    }
    const na=nextSessionOf(a), nb=nextSessionOf(b);
    return (na?new Date(na.startAt).getTime():Infinity)-(nb?new Date(nb.startAt).getTime():Infinity);
  });
  if(!candidates.length)return sendWhatsAppText(to, wanted?`No me sale ninguna de *${wanted}* con sesión ${dateQuery?.label||'hoy'}${partOfDay==='night'?' por la noche':''}. Si quiere, le enseño el resto de la cartelera.`:`Con la cartelera actual no tengo una recomendación que encaje ${dateQuery?.label||'hoy'}. Le puedo enseñar las películas disponibles.`);
  const top=candidates.slice(0,5);
  await updateConversationContext(to,{lastTopic:'showtimes',lastMovieOptions:top.map(m=>m.key),lastMovieKey:top[0]?.key||null,dateKeys,dateLabel:dateQuery?.label||''});
  // Nombrar títulos y horas en el texto, no solo en la lista interactiva.
  const lines=top.map((movie,i)=>{
    const s=nextSessionOf(movie);
    const dur=durationMinutes(movie);
    return `${i+1}. *${movie.title}*${s?` · ${shortTime(s.startAt)}`:''}${dur?` · ${dur} min`:''}${(movie.genres||[]).length?` · ${movie.genres.slice(0,2).join(', ')}`:''}`;
  });
  let extra='';
  const asksTotal=/\b(?:total|cuanto|cuánto|cuesta|sale|precio)\b/.test(t);
  const people=parsePeopleQuote(rawText);
  if(asksTotal && (people.adults||/pareja/.test(t))){
    const adults=people.adults||2;
    const rule=ticketDayPricingRule(dateKeys.length===1?dateKeys[0]:null,null,rawText);
    const c=cinemaConfig();
    const normal=rule.kind==='audience'?ticketPriceByLabel(c,/dia del espectador/,5):ticketPriceByLabel(c,/entrada normal/,6.5);
    let total=adults*normal;
    let barLine='';
    if(/palomitas|cotufas/.test(t)){
      const small=(products().popcorn||[])[0];
      const price=Number(small?.price||2.5);
      total+=price;
      barLine=` + unas palomitas pequeñas para compartir (${money(price)})`;
    }
    extra=`\n\n💶 Para *${adults} adultos* serían *${money(adults*normal)}* en entradas${barLine} = *${money(total)}* en total orientativo. Si quiere otro tamaño de palomitas o un combo, dígame cuál y se lo recalculo.`;
  }
  if(asksTotal && !extra){
    const normal=ticketPriceByLabel(cinemaConfig(),/entrada normal/,6.5);
    extra=`\n\n💶 La entrada normal es *${money(normal)}* (miércoles/jueves Día del Espectador: 5,00 €, excepto festivos).`;
  }
  const rows=top.map(movie=>({id:`movie:${movie.key}`,title:movie.title,description:[...(movie.genres||[]).slice(0,2),movie.ageRating].filter(Boolean).join(' · ')||'Ver ficha y sesiones'}));
  const intro=wanted?`De *${wanted}* ${dateQuery?.label||'hoy'}${partOfDay==='night'?' por la noche':''} le encaja:`:negatedHorror?'Sin miedo, le puede encajar:':'Le puede encajar:';
  return sendWhatsAppList(to,{header:'🎯 Te puede encajar',body:`${intro}\n${lines.join('\n')}${wantsShorter?'\n\nOrdenadas de más corta a más larga según la duración publicada.':''}${extra}`,button:'Elegir película',sections:[{title:'Opciones',rows}]});
}

/** Mensaje largo multi-intención (QA ronda 2): responder todas las partes. */
async function sendMultiTopicAnswer(to, rawText, dateQuery) {
  const t = normalizeCasualQuery(rawText);
  const topics = [
    detectAllergy(rawText),
    /\b(?:parking|aparcamiento|aparcar|coche)\b/.test(t),
    /\b(?:precio|cuanto|cuesta|vale|total)\b/.test(t),
    /\b(?:infantil|ninos|niños|merienda)\b/.test(t),
    /\b(?:domingo|sabado|sábado|viernes|hoy|manana|mañana)\b/.test(t)
  ].filter(Boolean).length;
  if (topics < 3 || rawText.length < 60) return null;
  const lines = [];
  const dateKeys = dateQuery?.dateKeys?.length ? dateQuery.dateKeys : [canaryDateKey(Date.now())];
  const dayLabel = dateQuery?.label || 'hoy';
  const kidSessions = (cinemaLive().sessions || [])
    .filter(sess => dateKeys.includes(canaryDateKey(sess.startAt)))
    .map(sess => ({ sess, movie: cinemaLive().movies.find(m => m.key === sess.movieKey) }))
    .filter(({ movie }) => movie && ((movie.genres || []).some(g => /infantil|animacion|animación|familiar/i.test(g)) || /todos los publicos|todos los públicos|\btp\b/i.test(movie.ageRating || '')))
    .sort((a, b) => new Date(a.sess.startAt) - new Date(b.sess.startAt));
  if (/\b(?:infantil|ninos|niños|sesion|sesión|pelicula|película)\b/.test(t)) {
    lines.push(kidSessions.length
      ? `🎬 *Sesión infantil ${dayLabel}:*\n${kidSessions.slice(0, 4).map(({ sess, movie }) => `• *${movie.title}* · ${shortTime(sess.startAt)}${sess.room ? ` · Sala ${sess.room}` : ''}`).join('\n')}`
      : `🎬 Ahora mismo no veo una sesión infantil publicada ${dayLabel}; la cartelera suele salir 1-2 semanas antes y se lo puede confirmar el personal.`);
  }
  if (detectAllergy(rawText)) lines.push(allergyAnswer(rawText));
  const childAge = Number(t.match(/\b(?:nina|niña|nino|niño|hija|hijo|peque)\b[^.]{0,24}?(\d{1,2})\s+anos\b/)?.[1] || t.match(/\b(\d{1,2})\s+anos\b/)?.[1] || NaN);
  const adults = /\b(?:una adulta|un adulto|yo sola|yo solo)\b/.test(t) ? 1 : (parsePeopleQuote(rawText).adults || 0);
  if (/\b(?:precio|cuanto|cuesta|vale|total)\b/.test(t) && (Number.isFinite(childAge) || adults)) {
    const c = cinemaConfig();
    const normal = ticketPriceByLabel(c, /entrada normal/, 6.5);
    const reduced = 5;
    const childPrice = !Number.isFinite(childAge) ? null : childAge <= 3 ? 0 : childAge < 7 ? reduced : normal;
    const parts = [];
    if (childPrice != null) parts.push(`niña/o de ${childAge} años: *${money(childPrice)}*${childAge <= 3 ? ' (gratis)' : ''}`);
    if (adults) parts.push(`${adults} adulta/o: *${money(adults * normal)}*`);
    const total = (childPrice || 0) + adults * normal;
    lines.push(`🎟️ *Precio:* ${parts.join(' + ')} = *${money(total)}* en total a tarifa normal.${dateKeys.some(k => new Date(`${k}T12:00:00Z`).getUTCDay() === 0) ? ' Si es la matinal del domingo a las 12:00, la entrada adulta baja a 5,00 €.' : ''}${familiaNumerosaNote(rawText)}`);
  }
  if (/\b(?:parking|aparcamiento|aparcar|coche)\b/.test(t)) {
    lines.push('🚗 *Parking:* 3 horas gratis con su entrada de cine (validación en taquilla). Entrada del parking: C. Noelia Afonso Cabrera.');
  }
  if (!lines.length) return null;
  return sendWhatsAppButtons(to, lines.join('\n\n'), [
    { id: 'menu:showtimes', title: '🎞️ Cartelera' },
    { id: 'human:request', title: '👤 Personal' },
    { id: 'menu:home', title: '🏠 Menú' }
  ]);
}

/** Seguimientos cortos v2.31 resueltos con contexto, no como títulos. */
async function sendShortFollowup(to, kind, text, { ctx, movie, effectiveDate }) {
  const todayKey = canaryDateKey(Date.now());
  const addDays = (key, days) => {
    const d = new Date(`${key}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  };
  const weekdayIndex = { domingo:0, lunes:1, martes:2, miercoles:3, jueves:4, viernes:5, sabado:6 };
  let dateKeys = effectiveDate?.dateKeys?.length ? effectiveDate.dateKeys : (ctx.dateKeys?.length ? ctx.dateKeys : [todayKey]);
  let label = effectiveDate?.label || ctx.dateLabel || 'hoy';
  if (kind === 'tomorrow') { dateKeys = [addDays(todayKey, 1)]; label = 'mañana'; }
  if (kind === 'day_after_tomorrow') { dateKeys = [addDays(todayKey, 2)]; label = 'pasado mañana'; }
  if (kind === 'today') { dateKeys = [todayKey]; label = 'hoy'; }
  if (kind === 'weekday') {
    const name = normalizeCasualQuery(text).match(/lunes|martes|miercoles|jueves|viernes|sabado|domingo/)?.[0];
    const target = weekdayIndex[name];
    const current = new Date(`${todayKey}T12:00:00Z`).getUTCDay();
    const delta = (target - current + 7) % 7;
    dateKeys = [addDays(todayKey, delta)]; label = delta === 0 ? `hoy ${name}` : `el ${name}`;
  }
  if (['tomorrow','day_after_tomorrow','weekday','today'].includes(kind)) {
    await updateConversationContext(to, { dateKeys, dateLabel: label, lastTopic: movie ? 'movie' : 'showtimes', lastMovieKey: movie?.key || ctx.lastMovieKey || null });
    if (movie) {
      const ss = sessionsForMovie(movie.key, { futureOnly: true }).filter(x => dateKeys.includes(canaryDateKey(x.startAt)));
      if (ss.length) return sendWhatsAppButtons(to, `🎬 *${movie.title}* ${label}:\n${ss.map(x => `• ${shortTime(x.startAt)}${x.room ? ` · Sala ${x.room}` : ''}`).join('\n')}`, [
        { id: `movie:${movie.key}`, title: '🎟️ Ver compra' }, { id: 'menu:showtimes', title: '🎞️ Cartelera' }
      ]);
      return sendWhatsAppButtons(to, `🎬 De *${movie.title}* no veo sesiones publicadas ${label}. La cartelera suele salir con 1-2 semanas; puedo mostrarle todo lo de ese día.`, [
        { id: 'menu:showtimes', title: `🎞️ Cartelera ${label}` }, { id: 'human:request', title: '👤 Personal' }
      ]);
    }
    return sendMovieList(to, { dateQuery: { dateKeys, label, explicit: true, partOfDay: null } });
  }
  if (kind === 'price') {
    const head = movie ? `🎟️ *${movie.title}* ${label}\n` : '';
    return sendWhatsAppButtons(to, `${head}${truncate(priceCategoryText('tickets'), 700)}\n\nMiércoles y jueves es día del espectador a 5,00 €, salvo festivos.`, [
      { id: 'menu:showtimes', title: '🎞️ Cartelera' }, { id: 'human:request', title: '👤 Personal' }
    ]);
  }
  if (kind === 'time') {
    if (!movie) return sendMovieList(to, { dateQuery: { dateKeys, label, explicit: true, partOfDay: null } });
    const ss = sessionsForMovie(movie.key, { futureOnly: true }).filter(x => dateKeys.includes(canaryDateKey(x.startAt)));
    return sendWhatsAppText(to, ss.length
      ? `🕒 *${movie.title}* ${label}: ${ss.map(x => `*${shortTime(x.startAt)}*${x.room ? ` (Sala ${x.room})` : ''}`).join(' · ')}`
      : `🕒 De *${movie.title}* no veo sesiones ${label}; dígame otro día y se lo miro.`);
  }
  if (kind === 'duration') {
    if (!movie) return sendWhatsAppText(to, '⏱️ ¿De qué película? Dígame el título y le digo la duración exacta.');
    const mins = durationMinutes(movie);
    return sendWhatsAppText(to, mins
      ? `⏱️ *${movie.title}* dura *${mins} minutos*${movie.duration ? ` (${movie.duration})` : ''}. Sume unos 15 min de anuncios para calcular la salida.`
      : `⏱️ No tengo la duración verificada de *${movie.title}* ahora mismo; se lo confirma el personal.`);
  }
  if (kind === 'where') {
    const c = cinemaConfig();
    return sendWhatsAppButtons(to, `📍 *Cines Zentral Center*\nAvda. Antonio Domínguez, 5\n38660 Playa de las Américas · Arona · Tenerife\n\n🚗 Parking: 3 horas gratis con su entrada (validación en taquilla), entrada por C. Noelia Afonso Cabrera.\n📞 ${c?.business?.phone || '600 907 823'}`, [
      { id: 'menu:showtimes', title: '🎞️ Cartelera' }, { id: 'menu:home', title: '🏠 Menú' }
    ]);
  }
  return null;
}

async function handleNaturalText(to, text, name, options = {}) {
  await ensureFreshCinema();
  let ctx = conversationContext(to);

  // Salida explícita de cualquier flujo: "menú", "olvida el cumpleaños"…
  if (isFlowExitCommand(text)) {
    await clearConversationContext(to);
    return sendWhatsAppButtons(to, 'Perfecto, empezamos de nuevo. ¿En qué podemos ayudarle?', [
      { id:'menu:showtimes', title:'🎞️ Cartelera' },
      { id:'menu:prices', title:'💶 Precios' },
      { id:'human:request', title:'👤 Personal' }
    ]);
  }
  // Tarta de fuera: sí, en cualquier contexto (bug en vivo v2.28: sin flujo
  // de cumpleaños caía en outside_food/fallback «dato no confirmado»).
  {
    const cake = outsideCakeAnswer(text);
    if (cake) return sendWhatsAppButtons(to, cake, [
      { id:'info:birthdays', title:'🎂 Cumpleaños' },
      { id:'human:request', title:'👤 Personal' },
      { id:'menu:home', title:'🏠 Menú' }
    ]);
  }
  // QA en vivo v2.29: «Y comida?», «Jajaaa» y «Eres retrasado?» se
  // buscaron como películas. Conversación nunca es título.
  {
    const single = singleLetterAnswer(text);
    if (single) return sendWhatsAppButtons(to, single, [
      { id:'menu:showtimes', title:'🎞️ Cartelera' },
      { id:'menu:prices', title:'💶 Precios' },
      { id:'human:request', title:'👤 Personal' }
    ]);
    const followup = domainFollowupAnswer(text);
    if (followup) return sendWhatsAppButtons(to, followup, [
      { id:'menu:showtimes', title:'🎞️ Cartelera' },
      { id:'human:request', title:'👤 Personal' },
      { id:'menu:home', title:'🏠 Menú' }
    ]);
    const insult = botInsultAnswer(text);
    if (insult) return sendWhatsAppButtons(to, insult, [
      { id:'human:request', title:'👤 Hablar con personal' },
      { id:'menu:showtimes', title:'🎞️ Cartelera' },
      { id:'menu:home', title:'🏠 Menú' }
    ]);
    const laugh = laughterAnswer(text);
    if (laugh && !ctx.birthdayPlan?.active) return sendWhatsAppText(to, laugh);
  }
  // Contexto de flujo caducado: tras 6 h sin actividad no seguimos un
  // cumpleaños viejo como si fuera la misma conversación.
  const ctxUpdated = Date.parse(ctx.updatedAt || ctx.birthdayPlan?.updatedAt || '');
  if (ctx.birthdayPlan?.active && Number.isFinite(ctxUpdated) && Date.now()-ctxUpdated > 6*60*60*1000) {
    await updateConversationContext(to,{birthdayPlan:null,lastTopic:'home',pendingQuote:null,pendingVisitPlan:null});
    ctx = conversationContext(to);
  }

  // Dialogue manager runs before intent classification. A reply such as “1” or
  // “la segunda” acts on the pending list instead of becoming a new web search.
  const conversationTurn=analyzeConversationTurn(text,ctx);
  if(conversationTurn.type==='choice') {
    if(conversationTurn.pending?.kind==='release_movie') {
      return sendSelectedReleaseCandidate(to,conversationTurn.choice.option,ctx);
    }
    if(conversationTurn.pending?.kind==='movie_knowledge') {
      return sendSelectedMovieKnowledgeCandidate(to,conversationTurn.choice.option,conversationTurn.pending,ctx);
    }
  }
  if(conversationTurn.type==='invalid_choice') {
    const max=conversationTurn.pending?.options?.length || 0;
    return sendWhatsAppText(to,max ? `Esa opción no corresponde con la lista anterior. Elige del 1 al ${max} o dígame parte del título.` : 'Dígame el título de la película y lo reviso.');
  }

  const dateQuery = parseWhatsAppDateQuery(text);
  const timeQuery = parseWhatsAppTimeQuery(text);
  const requestedMinutes = timeQuery.minutes;
  const requestedTimeMode = timeQuery.mode;
  let intent = conversationTurn.intent || 'unknown';

  if (ctx.birthdayPlan?.active && isStrongTopicChange(text,intent)) {
    await updateConversationContext(to,{birthdayPlan:null,lastTopic:'home',pendingQuote:null,pendingVisitPlan:null});
    ctx = { ...ctx, birthdayPlan:null, lastTopic:'home', pendingQuote:null, pendingVisitPlan:null };
  }

  // QA ronda 2: fecha imposible, alergias y respuestas seguras con
  // prioridad sobre precio/producto/cartelera. Nunca fallback vacío.
  if (dateQuery.invalidDate) {
    return sendWhatsAppButtons(to, `📅 Esa fecha no existe en el calendario: el *${dateQuery.invalidDate.label}* no es un día válido. ¿Me lo corrige, por favor? Por ejemplo, dígame el día y el mes que quería decir y le miro las sesiones.`, [
      { id: 'menu:showtimes', title: '🎞️ Cartelera' },
      { id: 'human:request', title: '👤 Personal' }
    ]);
  }
  {
    const emoji = emojiBirthdayAnswer(text);
    if (emoji) return sendWhatsAppButtons(to, emoji, [
      { id: 'info:birthdays', title: '🎂 Cumpleaños' },
      { id: 'menu:showtimes', title: '🎞️ Cartelera' },
      { id: 'human:request', title: '👤 Personal' }
    ]);
    const closing = closingThanksAnswer(text);
    if (closing) return sendWhatsAppText(to, closing);
    const multi = await sendMultiTopicAnswer(to, text, dateQuery);
    if (multi) return multi;
    if (detectAllergy(text)) {
      await recordKnowledgeGap(text,'alergenos');
      return sendWhatsAppButtons(to, allergyAnswer(text), [
        { id: 'human:request', title: '👤 Preguntar al personal' },
        { id: 'menu:home', title: '🏠 Menú' }
      ]);
    }
    const insult = insultPriceAnswer(text);
    if (insult) return sendWhatsAppButtons(to, insult, [
      { id: 'menu:showtimes', title: '🎞️ Ver sesiones' },
      { id: 'human:request', title: '👤 Personal' }
    ]);
    const baby = babyAnswer(text);
    if (baby && !ctx.birthdayPlan?.active) return sendWhatsAppButtons(to, baby, [
      { id: 'menu:showtimes', title: '🎞️ Cartelera infantil' },
      { id: 'human:request', title: '👤 Personal' }
    ]);
    const unconfirmed = unconfirmedPolicyAnswer(text);
    if (unconfirmed) {
      await recordKnowledgeGap(text, unconfirmed.kind);
      return sendWhatsAppButtons(to, unconfirmed.answer, [
        { id: 'human:request', title: '👤 Preguntar al personal' },
        { id: 'menu:showtimes', title: '🎞️ Cartelera' },
        { id: 'menu:home', title: '🏠 Menú' }
      ]);
    }
    const safe = adultBirthdayAnswer(text);
    if (safe) return sendWhatsAppButtons(to, safe, [
      { id: 'human:request', title: '👤 Preguntar al personal' },
      { id: 'menu:showtimes', title: '🎞️ Cartelera' },
      { id: 'menu:home', title: '🏠 Menú' }
    ]);
    const correctedGenre = genreCorrection(text);
    if (correctedGenre) {
      const q = dateQuery.explicit ? dateQuery : (ctx.dateKeys?.length ? { dateKeys: ctx.dateKeys, label: ctx.dateLabel || '', explicit: true, partOfDay: ctx.partOfDay || null } : dateQuery);
      return sendRecommendation(to, `recomiéndame una de ${correctedGenre}`, q);
    }
    const friends = friendsGroupAnswer(text);
    if (friends && intent === 'groups') return sendWhatsAppButtons(to, friends, [
      { id: 'human:request', title: '👤 Confirmar con personal' },
      { id: 'menu:showtimes', title: '🎞️ Cartelera' }
    ]);
  }

  // Inglés básico: responder en inglés sin romper el flujo en español.
  if (looksEnglish(text)) {
    const tEn=normalizeText(text);
    if (/english|subtitles|original version|vo\b/.test(tEn)) {
      return sendWhatsAppText(to,'🎬 All our films are shown *in Spanish*. We do not offer original-version or subtitled screenings.');
    }
    if (/last showing|last session|latest/.test(tEn)) {
      const todayKey=canaryDateKey(Date.now());
      const sessions=(cinemaLive().sessions||[]).filter(x=>canaryDateKey(x.startAt)===todayKey).sort((a,b)=>new Date(a.startAt)-new Date(b.startAt));
      const last=sessions[sessions.length-1];
      const movie=last?cinemaLive().movies.find(m=>m.key===last.movieKey):null;
      return sendWhatsAppText(to,last?`🕒 Today's last showing is *${movie?.title||'the last film'}* at *${shortTime(last.startAt)}*${last.room?` (Screen ${last.room})`:''}.`:'🕒 I do not see any showings published for today.');
    }
    if (/how much|price|cost|tickets/.test(tEn)) {
      const adults=Number(tEn.match(/\b(\d{1,2})\s+adults?\b/)?.[1])||2;
      const normal=ticketPriceByLabel(cinemaConfig(),/entrada normal/,6.5);
      return sendWhatsAppText(to,`🎟️ A standard ticket is *${money(normal)}*. For *${adults} adults* that is *${money(normal*adults)}* in total.`);
    }
    return sendWhatsAppText(to,'Hello! I can help with showtimes, prices and birthday parties. Please note all films are shown in Spanish.');
  }

  // Políticas seguras sin inventar (QA 2026-12-13).
  {
    const tSafe=normalizeCasualQuery(text);
    {
      const c=cinemaConfig();
      const refusal=safeRefusalAnswer(text,{phone:c?.business?.phone,email:c?.business?.customerServiceEmail});
      if (refusal) return sendWhatsAppText(to, refusal);
    }
    if (/\b(?:puedo entrar solo|entrar solo|menor solo|sin (?:mis )?padres|tengo 1[0-7] anos|tengo 1[0-7] años)\b/.test(tSafe) && /\b(?:solo|sola|sin|entrar|puedo)\b/.test(tSafe)) {
      await recordKnowledgeGap(text,'menor_solo');
      return sendWhatsAppButtons(to,'Depende de la *calificación por edades de la película* elegida; no quiero darle una edad general incorrecta. Dígame qué película quiere ver y se lo confirmo, o se lo revisa el personal.',[
        {id:'menu:showtimes',title:'🎞️ Cartelera'},{id:'human:request',title:'👤 Personal'}
      ]);
    }
    if (/\b(?:llego tarde|llegar tarde|llegamos tarde|20 minutos tarde|media hora tarde|empezada la peli|ya empezo)\b/.test(tSafe) && /\b(?:dejan entrar|puedo entrar|me dejan|entrar)\b/.test(tSafe)) {
      await recordKnowledgeGap(text,'entrada_tarde');
      return sendWhatsAppButtons(to,'Eso se lo tiene que confirmar el personal de taquilla según la sesión y cuánto haya empezado; prefiero no prometerle la entrada. Si puede, acérquese a taquilla o le paso con el personal.',[
        {id:'human:request',title:'👤 Personal'},{id:'menu:showtimes',title:'🎞️ Cartelera'}
      ]);
    }
    const service=specificServiceAnswer(text);
    if(service && /\b(?:piscina|perro|mascota|gato)\b/.test(tSafe)) return sendWhatsAppText(to,service);
  }

  // El estado de cumpleaños se resuelve antes de reconocer títulos. Así respuestas
  // como "Perfecto", "vale" o "sí" nunca pueden convertirse en una película.
  const birthdayReply = birthdayReplyKind(text);
  if (ctx.birthdayPlan?.active && birthdayReply) {
    if (ctx.birthdayPlan.awaitingHandoffConfirmation && birthdayReply === 'affirm') {
      const baseSummary = birthdayHandoffSummary(ctx.birthdayPlan, cinemaConfig());
      const availability=birthdayAvailabilitySummary(ctx.birthdayPlan);
      const summary = [baseSummary,availability].filter(Boolean).join('\n\n');
      await updateConversationContext(to, {
        birthdayPlan: { ...ctx.birthdayPlan, awaitingHandoffConfirmation: false, awaitingMovieSelection: false },
        lastTopic: 'birthdays'
      });
      return requestHumanHandoff(to, name, summary, { intent: 'birthdays', confidence: 1 });
    }
    return sendBirthdayConversation(to, text, {
      ctx,
      dateQuery: ctx.birthdayPlan?.dateKeys?.length ? {
        dateKeys: ctx.birthdayPlan.dateKeys,
        label: ctx.birthdayPlan.dateLabel || '',
        explicit: true,
        partOfDay: null
      } : dateQuery,
      requestedMinutes
    });
  }

  // Tras una pregunta de estrenos, permitir que el cliente responda solo con el título:
  // “¿cuándo sale?” → “Shrek 5”. No convertimos cualquier palabra desconocida en una búsqueda web.
  if (intent === 'unknown' && ctx.lastTopic === 'premieres' && String(text || '').trim().length <= 100) {
    intent = 'premieres';
  } else if (intent === 'unknown' && looksLikeBareMovieTitle(text)) {
    // En un chat de cine, “Shrek 5?” / “Pepe?” suele significar “¿la tenéis / cuándo llega?”.
    // Solo se activa para textos muy cortos que no contienen palabras de otra consulta.
    intent = 'premieres';
  }
  const movieMatch = movieMatchAmbiguity(text);
  let movie = movieMatch.ranked[0]?.movie || null;
  const ordinal = ordinalChoice(text);
  if(!movie && ordinal != null && ctx.lastTopic === 'showtimes' && Array.isArray(ctx.lastMovieOptions)) {
    const key=ctx.lastMovieOptions[ordinal];
    if(key) movie=cinemaLive().movies.find(item=>item.key===key)||null;
  }

  // Seguimientos naturales: “¿y mañana?”, “¿y a las 9?”, “¿y el jueves?”
  if (!movie && ctx.lastMovieKey && isContextualFollowup(text)) {
    movie = cinemaLive().movies.find(item => item.key === ctx.lastMovieKey) || null;
  }
  const effectiveDate = dateQuery.explicit
    ? dateQuery
    : (isContextualFollowup(text) && ctx.dateKeys?.length ? { dateKeys: ctx.dateKeys, label: ctx.dateLabel || '', explicit: true, partOfDay: ctx.partOfDay || null } : { dateKeys: [], label: '', explicit: false, partOfDay: null });
  const effectiveMinutes = requestedMinutes != null ? requestedMinutes : (isContextualFollowup(text) ? (ctx.requestedMinutes ?? null) : null);
  const effectiveTimeMode = requestedMinutes != null ? requestedTimeMode : (isContextualFollowup(text) ? (ctx.timeMode ?? null) : null);
  {
    const followKind = shortFollowupKind(text);
    if (followKind && !ctx.birthdayPlan?.active) {
      const followMovie = movie || (ctx.lastMovieKey ? cinemaLive().movies.find(item => item.key === ctx.lastMovieKey) : null);
      const handled = await sendShortFollowup(to, followKind, text, { ctx, movie: followMovie, effectiveDate });
      if (handled) return handled;
    }
  }
  {
    const exitQ = exitTimeQuestion(text);
    if (exitQ && (exitQ.startMinutes != null || /\b(?:bus|guagua|autobus|salimos|salgo)\b/.test(normalizeCasualQuery(text)))) {
      const exitMovie = movie || (ctx.lastMovieKey ? cinemaLive().movies.find(item => item.key === ctx.lastMovieKey) : null);
      return sendWhatsAppText(to, exitTimeAnswer(text, { movieTitle: exitMovie?.title || null, durationMin: durationMinutes(exitMovie) }));
    }
  }
  const dateCorrection = mismatchNotice(dateQuery);
  const knowledgeKinds = detectMovieKnowledgeQuestions(text);

  // V2.15: memoria estructurada + decisión interna. No redacta por sí sola:
  // solo conserva contexto, confianza, urgencia y la siguiente acción esperable.
  const turnDecision = buildTurnDecision({ rawText:text, intent, movie, ctx, dateQuery:effectiveDate, timeQuery:{minutes:effectiveMinutes,mode:effectiveTimeMode} });
  const parsedParty = parsePeopleQuote(text);
  const hasParty = parsedParty.adults !== undefined || parsedParty.children !== undefined || (parsedParty.ages?.length || 0) > 0;
  const caseFacts = extractCaseFacts(text);
  const memory = mergeStructuredMemory(ctx.memory || {}, {
    intent,
    goal: goalFromIntent(intent),
    movieKey: movie?.key || null,
    movieTitle: movie?.title || null,
    dateKeys: effectiveDate.dateKeys || [],
    dateLabel: effectiveDate.label || '',
    requestedMinutes: effectiveMinutes,
    timeMode: effectiveTimeMode,
    party: hasParty ? parsedParty : null,
    sentiment: turnDecision.sentiment,
    urgency: turnDecision.urgency,
    confidence: turnDecision.confidence,
    nextAction: turnDecision.nextAction,
    caseFacts
  });
  await updateConversationContext(to, { memory, lastIntent:intent, confidence:turnDecision.confidence, urgency:turnDecision.urgency, sentiment:turnDecision.sentiment, nextAction:turnDecision.nextAction });
  await recordDecisionAnalytics(to,intent,turnDecision);

  // “La segunda”, “la tercera”… reutiliza las opciones que acabamos de mostrar.
  if(ordinal != null && !findWhatsAppMovie(text) && ctx.lastTopic === 'movie' && Array.isArray(ctx.lastSessionOptions)) {
    const sessionId=ctx.lastSessionOptions[ordinal];
    const session=cinemaLive().sessions.find(item=>String(item.id)===String(sessionId));
    if(session) return sendSessionPurchase(to,session);
  }

  // Si veníamos de un cálculo y el usuario responde solo con edades, continuamos.
  if (ctx.pendingQuote && parseAges(text).length && intent === 'unknown') {
    if(ctx.lastTopic==='visit_plan' && ctx.pendingVisitPlan) {
      const pp=ctx.pendingVisitPlan;
      const originalMovie=pp.movieKey?cinemaLive().movies.find(item=>item.key===pp.movieKey):movie;
      const reconstructed=`${pp.rawText||''} ${text}`.trim();
      return sendVisitPlan(to,reconstructed,{movie:originalMovie||null,dateQuery:{dateKeys:pp.dateKeys||[],label:pp.dateLabel||'',partOfDay:pp.partOfDay||null,explicit:Boolean(pp.dateKeys?.length)},requestedMinutes:pp.requestedMinutes??null,timeMode:pp.timeMode||null,ctx});
    }
    const result=ticketQuoteAnswer(text,ctx.pendingQuote,{ dateKeys:ctx.dateKeys||[], dateLabel:ctx.dateLabel||'', requestedMinutes:ctx.requestedMinutes??null, rawText:ctx.pendingQuote?.dateRawText||text });
    if(result){await updateConversationContext(to,{pendingQuote:result.pending,lastTopic:'prices'});return sendWhatsAppText(to,result.text);}
  }

  // La petición explícita de una persona siempre manda sobre película/hora.
  // Evita que "quiero hablar con alguien por Coyote a las 9" abra la compra.
  if (intent === 'human') return requestHumanHandoff(to, name, text, { intent, movie, confidence:turnDecision.confidence });

  if (intent === 'purchase_issue') {
    await sendWhatsAppText(to,'Vaya, siento el fallo. Si el pago se hizo y le llegó el correo con el localizador, *no repita la compra* para evitar un segundo cargo.\n\nPara que el personal lo revise y, si los asientos no están asignados, se los reserve, mándeme por aquí:\n• Nombre y apellidos de la compra\n• Captura del correo o del pago realizado\n• Película, día y hora de la sesión\n\nLa compra online la gestiona *Kinetike*; con esos datos el personal puede localizarla con ellos. Le paso ahora con el personal y todo lo que envíe les llega directamente. Nunca le pediremos datos de su tarjeta.');
    return requestHumanHandoff(to,name,text,{ intent, movie, confidence:turnDecision.confidence });
  }
  if (intent === 'refund') {
    await sendWhatsAppText(to,'Con *3 años o menos no paga* entrada; con más de 3 sí. Para cancelar o cambiar: si las entradas se compraron *en taquilla*, se gestiona en la propia taquilla. Si se compraron *online*, debe comunicarse con *Kinetike* indicando nombre, número de teléfono y número localizador. Le paso también su caso al personal por si pueden ayudarle; déjeles la película, el día/hora y el localizador.');
    return requestHumanHandoff(to,name,text,{ intent, movie, confidence:turnDecision.confidence });
  }
  if (intent === 'lost_property') {
    await sendWhatsAppText(to,lostPropertyAnswer(text));
    return requestHumanHandoff(to,name,text,{ intent, movie, confidence:turnDecision.confidence });
  }
  if (intent === 'complaint') {
    await sendWhatsAppText(to,complaintAnswer(text));
    return requestHumanHandoff(to,name,text,{ intent, movie, confidence:turnDecision.confidence });
  }

  // Cumpleaños tiene memoria propia. Si ya estamos organizando uno, frases cortas como
  // “7 niños y 2 adultos”, “Coyote”, “¿qué hora tendrá el sábado?” o
  // “¿hay menú para padres?” continúan la misma conversación en vez de saltar a
  // precios/cartelera genéricos.
  const birthdayActive = Boolean(ctx.birthdayPlan?.active);
  const birthdayGenericPriceFollowup = birthdayActive &&
    /^\s*(?:cuanto cuesta|cuánto cuesta|precio|y el precio|cuanto sale|cuánto sale)\s*\??\s*$/i.test(text);
  const birthdayWords=/\b(?:cumple|cumpleanos|merienda|pack|tarta|pastel|bizcocho|globos|decoracion|celiac|alergi|senal)\b/.test(normalizeCasualQuery(text));
  const clearOtherIntent=['showtimes','prices','combos','recommendation','location','parking','hours','language','contact','payment_methods','outside_food','accessibility','groups','occupancy','premieres','trailer','live','visit_plan'].includes(intent) && !birthdayWords;
  const birthdayContextTurn = intent === 'birthdays' || (
    birthdayActive && !clearOtherIntent && (
      isBirthdayFollowup(text) ||
      Boolean(movie) ||
      Boolean(dateQuery.explicit) ||
      requestedMinutes != null ||
      hasParty ||
      Number.isFinite(birthdayPackNumber(text)) ||
      Boolean(ctx.birthdayPlan?.active && /^\s*\d{1,3}\s*$/.test(text)) ||
      birthdayGenericPriceFollowup
    )
  );

  if (birthdayContextTurn) {
    return sendBirthdayConversation(to, text, {
      ctx,
      movie,
      dateQuery: dateQuery.explicit ? dateQuery : (ctx.birthdayPlan?.dateKeys?.length ? {
        dateKeys: ctx.birthdayPlan.dateKeys,
        label: ctx.birthdayPlan.dateLabel || '',
        explicit: true,
        partOfDay: null
      } : dateQuery),
      requestedMinutes
    });
  }

  // Movie Knowledge Engine. Puede responder varias preguntas de la misma película
  // en un solo turno y conserva el título para seguimientos como “¿y quién sale?”.
  // Sala, idioma, venta online y hora de fin siguen siendo datos operativos del cine
  // y se resuelven más abajo con Kinetike.
  const externalKnowledgeKinds=knowledgeKinds.filter(kind=>![
    'room','language','sale_status','end_time'
  ].includes(kind));
  if(externalKnowledgeKinds.length && !movieMatch.ambiguous) {
    return sendMovieKnowledgeQuestion(to,text,externalKnowledgeKinds,movie,ctx);
  }

  if (movieMatch.ambiguous && !['human','purchase_issue','refund','lost_property','complaint'].includes(intent)) {
    return sendMovieClarification(to,movieMatch.ranked,{
      dateKeys:effectiveDate.dateKeys||[],dateLabel:effectiveDate.label||'',
      requestedMinutes:effectiveMinutes,timeMode:effectiveTimeMode,partOfDay:effectiveDate.partOfDay||null
    });
  }

  // Histórico de cartelera: diferencia una película desconocida de una que sí estuvo
  // en Zentral pero ya salió. Solo afirmamos que se fue si la cartelera actual está
  // fresca; con datos stale sería demasiado fácil dar un falso negativo.
  if (!movie && asksPastMovieStatus(text)) {
    const historical=historicalMovieMatch(text);
    if(historical?.movie) {
      if(cinemaLive().stale) {
        return sendWhatsAppText(to,`Tengo registrada *${historical.movie.title}* en el histórico, pero ahora mismo la cartelera está usando una copia guardada. Prefiero refrescarla antes de decirte si ya salió definitivamente.`);
      }
      const answer=historicalMovieStatusText(historical.movie);
      if(answer) return sendWhatsAppButtons(to,answer,[
        {id:'menu:showtimes',title:'🎞️ Cartelera actual'},
        {id:'menu:home',title:'🏠 Menú'}
      ]);
    }
  }

  if (intent === 'language' && !movie) return sendWhatsAppText(to,cinemaLanguageAnswer());

  if (intent === 'groups') {
    return sendGroupLead(to, name, text, { movie, dateQuery: effectiveDate, confidence: turnDecision.confidence });
  }
  if (['accessibility','payment_methods','outside_food','seat_layout','child_pays'].includes(intent)) {
    // Políticas confirmadas: se responden, no son knowledge gaps.
    const body=unknownPolicyAnswer(intent);
    return sendWhatsAppButtons(to,body,[
      {id:'human:request',title:'👤 Preguntar al personal'},
      {id:'menu:showtimes',title:'🎞️ Cartelera'},
      {id:'menu:home',title:'🏠 Menú'}
    ]);
  }

  if (intent === 'occupancy') {
    const soldOut=/\b(?:agotad\w*|sin entradas|no quedan entradas|sold out)\b/.test(normalizeCasualQuery(text));
    const capacity=roomCapacityAnswer(text);
    if(capacity)return sendWhatsAppText(to,capacity);
    const q=effectiveDate.dateKeys?.length?effectiveDate:{dateKeys:[canaryDateKey(Date.now())],label:'hoy',explicit:false,partOfDay:null};

    if(movie && effectiveMinutes!=null) {
      const match=findMatchingSession(movie,effectiveMinutes,q,q.partOfDay,effectiveTimeMode);
      if(match?.session) {
        const sale=whatsappSessionSaleState(match.session);
        const seats=sessionAvailableSeats(match.session);
        const availability=seats!=null
          ? `Según el contador de Zentral aparecen *${seats} butacas libres* ahora mismo.`
          : sale.online
            ? 'La venta online sigue abierta, pero el contador de butacas no está disponible para esa sesión ahora mismo.'
            : sale.state==='started'
              ? 'La sesión ya ha empezado y no tengo un contador de butacas fiable para ese momento.'
              : 'La venta online ya está cerrada para esa sesión; en taquilla pueden confirmar si queda disponibilidad.';
        return sendWhatsAppButtons(to,`🎟️ *${movie.title} · ${shortTime(match.session.startAt)}*${match.session.room?` · Sala ${match.session.room}`:''}\n\n${availability}`,[
          ...(sale.online?[{id:`session:${match.session.id}`,title:'🎟️ Ver compra'}]:[]),
          {id:'menu:showtimes',title:'🎞️ Otras sesiones'},
          {id:'human:request',title:'👤 Personal'}
        ].slice(0,3));
      }
    }

    const candidateSessions=(movie?sessionsForMovie(movie.key,{futureOnly:true}):(cinemaLive().sessions||[]).filter(session=>new Date(session.startAt).getTime()>Date.now()))
      .filter(session=>q.dateKeys?.length ? q.dateKeys.includes(canaryDateKey(session.startAt)) : true)
      .filter(session=>sessionAvailableSeats(session)!=null);

    if(candidateSessions.length) {
      const asksMost=/mas sitio|más sitio|mas vacia|más vacía|menos llena|mayor disponibilidad/.test(normalizeText(text));
      const sorted=[...candidateSessions].sort((a,b)=>asksMost
        ? sessionAvailableSeats(b)-sessionAvailableSeats(a)
        : new Date(a.startAt)-new Date(b.startAt));
      const lines=sorted.slice(0,6).map(session=>{
        const m=cinemaLive().movies.find(item=>item.key===session.movieKey);
        return `• *${m?.title||'Película'}* · ${shortTime(session.startAt)}${session.room?` · Sala ${session.room}`:''} · *${sessionAvailableSeats(session)} libres*`;
      });
      return sendWhatsAppButtons(to,`${soldOut?soldOutAdvice()+'\n\nAlternativas cercanas:\n':''}🪑 *Disponibilidad publicada ${q.label||'hoy'}*\n${lines.join('\n')}\n\nEl contador puede cambiar mientras se venden entradas.`,[
        {id:'menu:showtimes',title:'🎞️ Ver sesiones'},
        {id:'human:request',title:'👤 Personal'}
      ]);
    }

    const nearby=(cinemaLive().sessions||[]).filter(sess=>new Date(sess.startAt).getTime()>Date.now() && (q.dateKeys?.length?q.dateKeys.includes(canaryDateKey(sess.startAt)):true)).sort((a,b)=>new Date(a.startAt)-new Date(b.startAt)).slice(0,4)
      .map(sess=>{const m=cinemaLive().movies.find(item=>item.key===sess.movieKey);return `• *${m?.title||'Película'}* · ${shortTime(sess.startAt)}${sess.room?` · Sala ${sess.room}`:''}`;});
    return sendWhatsAppButtons(to,`${soldOut?soldOutAdvice()+'\n\n':''}Ahora mismo no tengo un contador de butacas en tiempo real para esa consulta. Sí puedo localizar la sesión y comprobar si la venta online sigue abierta.${nearby.length?`\n\nSesiones cercanas ${q.label||'hoy'}:\n${nearby.join('\n')}`:''}`,[
      {id:'menu:showtimes',title:'🎞️ Ver sesiones'},
      {id:'human:request',title:'👤 Preguntar al personal'}
    ]);
  }

  const infoQ = movie ? movieInfoQuestion(text) : null;
  if (movie && infoQ === 'duration') return sendWhatsAppText(to, `⏱️ *${movie.title}* dura ${movie.duration || 'una duración que no tengo verificada ahora mismo'}.`);
  if (movie && infoQ === 'language') return sendWhatsAppText(to,cinemaLanguageAnswer(movie));
  if (movie && infoQ === 'age') return sendWhatsAppText(to, `🔞 *${movie.title}*: ${movie.ageRating || 'no tengo una clasificación de edad verificada ahora mismo'}.`);
  if (movie && infoQ === 'synopsis') {
    const synopsis=String(movie.synopsis||'').trim();
    return synopsis?sendWhatsAppLongText(to,`🎬 *${movie.title}*\n\n${synopsis}`):sendWhatsAppText(to,`No tengo una sinopsis verificada de *${movie.title}* ahora mismo.`);
  }
  if (movie && infoQ === 'room') {
    const keys=effectiveDate.dateKeys?.length?effectiveDate.dateKeys:[canaryDateKey(Date.now())];
    const ss=sessionsForMovie(movie.key,{futureOnly:true}).filter(s=>keys.includes(canaryDateKey(s.startAt)));
    if(!ss.length)return sendWhatsAppText(to,`No veo sesiones verificadas de *${movie.title}* ${effectiveDate.label||'hoy'}.`);
    return sendWhatsAppText(to,`🏛️ *${movie.title}* ${effectiveDate.label||'hoy'}:\n${ss.map(s=>`• ${shortTime(s.startAt)} · Sala ${s.room||'por confirmar'}`).join('\n')}`);
  }
  if (movie && infoQ === 'end_time') {
    const duration=durationMinutes(movie);
    if(!duration)return sendWhatsAppText(to,`No tengo una duración verificada de *${movie.title}*, así que prefiero no calcularte una hora de finalización inventada.`);
    const keys=effectiveDate.dateKeys?.length?effectiveDate.dateKeys:[canaryDateKey(Date.now())];
    let ss=sessionsForMovie(movie.key,{futureOnly:true}).filter(s=>keys.includes(canaryDateKey(s.startAt)));
    if(effectiveMinutes!=null) {
      const match=findMatchingSession(movie,effectiveMinutes,{...effectiveDate,dateKeys:keys},effectiveDate.partOfDay,effectiveTimeMode);
      ss=match?.diff<=75?[match.session]:[];
    }
    if(!ss.length)return sendWhatsAppText(to,`No encuentro una sesión futura de *${movie.title}* que coincida con esa fecha/hora.`);
    return sendWhatsAppText(to,`⏱️ *${movie.title}* dura ${duration} min.\n${ss.slice(0,6).map(s=>`• ${sessionEndLine(movie,s)}`).join('\n')}\n\nLa hora de fin es una estimación de la película; sume unos 15 min de anuncios previos para calcular la salida real.`);
  }
  if (movie && infoQ === 'sale_status') {
    const keys=effectiveDate.dateKeys?.length?effectiveDate.dateKeys:[canaryDateKey(Date.now())];
    let ss=sessionsForMovie(movie.key,{futureOnly:true}).filter(s=>keys.includes(canaryDateKey(s.startAt)));
    if(effectiveMinutes!=null) {
      const match=findMatchingSession(movie,effectiveMinutes,{...effectiveDate,dateKeys:keys},effectiveDate.partOfDay,effectiveTimeMode);
      ss=match?.diff<=75?[match.session]:[];
    }
    if(!ss.length)return sendWhatsAppText(to,`No encuentro una sesión futura de *${movie.title}* que coincida con esa consulta.`);
    const lines=ss.slice(0,6).map(s=>{
      const sale=whatsappSessionSaleState(s);
      const status=sale.online?'✅ online abierta':sale.state==='started'?'🟢 ya empezó':'🔒 solo taquilla / online cerrada';
      return `• ${shortTime(s.startAt)}${s.room?` · Sala ${s.room}`:''} · ${status}`;
    });
    return sendWhatsAppText(to,`🎟️ *Estado de compra · ${movie.title}*\n${lines.join('\n')}`);
  }

  const orderQ=movie?sessionOrderQuestion(text):null;
  if(movie&&orderQ) {
    const keys=effectiveDate.dateKeys?.length?effectiveDate.dateKeys:[canaryDateKey(Date.now())];
    const ss=sessionsForMovie(movie.key,{futureOnly:true})
      .filter(s=>keys.includes(canaryDateKey(s.startAt)))
      .filter(s=>minutesInPartOfDay(localMinutesOfDay(s.startAt),effectiveDate.partOfDay));
    if(!ss.length)return sendWhatsAppText(to,`No veo sesiones futuras verificadas de *${movie.title}* ${effectiveDate.label||'hoy'}.`);
    const session=orderQ==='last'?ss[ss.length-1]:ss[0];
    const label=orderQ==='last'?'La última sesión':'La primera sesión';
    const sale=whatsappSessionSaleState(session);
    return sendWhatsAppButtons(to,`${label} de *${movie.title}* ${effectiveDate.label||'hoy'} es a las *${shortTime(session.startAt)}*${session.room?` · Sala ${session.room}`:''}.${sale.online?' La venta online está abierta.':sale.state==='started'?' La sesión ya ha empezado.':' La venta online ya está cerrada; consulta en taquilla.'}`,[
      ...(sale.online?[{id:`session:${session.id}`,title:'🎟️ Comprar'}]:[]),
      {id:`movie:${movie.key}`,title:'🎬 Todas las sesiones'},
      {id:'menu:showtimes',title:'🎞️ Cartelera'}
    ].slice(0,3));
  }

  {
    const orderAll=sessionOrderQuestion(text);
    if(orderAll && !movie) {
      const keys=effectiveDate.dateKeys?.length?effectiveDate.dateKeys:[canaryDateKey(Date.now())];
      const ss=(cinemaLive().sessions||[]).filter(x=>keys.includes(canaryDateKey(x.startAt))).sort((a,b)=>new Date(a.startAt)-new Date(b.startAt));
      if(ss.length){
        const session=orderAll==='last'?ss[ss.length-1]:ss[0];
        const m=cinemaLive().movies.find(x=>x.key===session.movieKey);
        return sendWhatsAppButtons(to,`🕒 La ${orderAll==='last'?'última':'primera'} sesión de ${effectiveDate.label||'hoy'} es *${m?.title||'la película'}* a las *${shortTime(session.startAt)}*${session.room?` · Sala ${session.room}`:''}.`,[
          {id:'menu:showtimes',title:'🎞️ Cartelera'},{id:'menu:prices',title:'💶 Precios'}
        ]);
      }
      return sendWhatsAppText(to,`No veo sesiones publicadas ${effectiveDate.label||'hoy'}.`);
    }
  }
  if (intent === 'compare_movies') return sendMovieComparison(to,text,effectiveDate);
  if (intent === 'visit_plan') return sendVisitPlan(to,text,{movie,dateQuery:effectiveDate,requestedMinutes:effectiveMinutes,timeMode:effectiveTimeMode,ctx});

  if (movie && effectiveMinutes != null) {
    const q=effectiveDate.dateKeys?.length?effectiveDate:{dateKeys:[canaryDateKey(Date.now())],label:'hoy',explicit:false,partOfDay:null};
    const match = findMatchingSession(movie, effectiveMinutes, q, q.partOfDay, effectiveTimeMode);
    if (match && !['after','before'].includes(effectiveTimeMode) && match.diff <= 75) {
      await updateConversationContext(to,{lastMovieKey:movie.key,dateKeys:q.dateKeys,dateLabel:q.label,requestedMinutes:effectiveMinutes,timeMode:effectiveTimeMode,partOfDay:q.partOfDay,lastTopic:'showtimes'});
      return sendSessionPurchase(to, match.session);
    }
  }

  if (intent === 'acknowledgement') return sendWhatsAppText(to,'Perfecto 👍');
  if (intent === 'thanks') return sendWhatsAppText(to,'¡De nada!');
  if (intent === 'goodbye') return sendWhatsAppText(to,'¡Hasta luego! Que disfrutes la peli 🎬');
  if (intent === 'capabilities') return sendWhatsAppText(to,'Puedo mirar la cartelera y los horarios reales, precios y combos, cumpleaños, parking y datos de una sesión. Si es algo que necesita revisión del cine, le paso con el personal.');
  if (intent === 'premieres' && movie) return sendMoviePremiere(to, movie);
  if (intent === 'premieres') {
    const title = releaseQuestionTitle(text, ctx);
    if (looksLikeReleaseQuestion(text) || title) return sendExternalMoviePremiere(to, text, ctx);
    return sendPremieres(to);
  }
  if (intent === 'recommendation') return sendRecommendation(to,text,effectiveDate);
  if (intent === 'trailer' && movie) return sendTrailer(to, movie);

  if (movie && config.whatsappFollowEnabled && /(?:no me avises|dejar de seguir|no avisar)/i.test(text)) {
    await setWhatsAppFollowing(to, movie.key, false);
    return sendWhatsAppText(to, `🔕 Ya no recibirás avisos de *${movie.title}*.`);
  }
  if (movie && config.whatsappFollowEnabled && /(?:avisame|avísame|notificame|notifícame|seguir|sigueme|sígueme)/i.test(text)) {
    await setWhatsAppFollowing(to, movie.key, true);
    return sendWhatsAppText(to, `🔔 Hecho. Te avisaré cuando cambien o aparezcan nuevas sesiones de *${movie.title}*.`);
  }

  const serviceAnswer=specificServiceAnswer(text);
  if(serviceAnswer) return sendWhatsAppText(to,serviceAnswer);

  const people=parsePeopleQuote(text);
  const asksTotal=people.adults!==undefined||people.children!==undefined;
  if ((intent==='prices'||asksTotal) && asksTotal) {
    const result=ticketQuoteAnswer(text,ctx.pendingQuote||null,{ dateKeys:effectiveDate.dateKeys||[], dateLabel:effectiveDate.label||'', requestedMinutes:effectiveMinutes, rawText:text });
    if(result){await updateConversationContext(to,{pendingQuote:result.pending,lastTopic:'prices'});return sendWhatsAppText(to,result.text);}
  }
  if (intent === 'prices' || intent === 'combos' || intent === 'unknown') {
    const exact=specificPriceAnswer(text,effectiveDate,effectiveMinutes);
    if(exact)return sendWhatsAppText(to,exact);
  }

  if (movie) {
    const q=effectiveDate.dateKeys?.length?effectiveDate:{dateKeys:[],label:'',explicit:false,partOfDay:null};
    await updateConversationContext(to,{lastMovieKey:movie.key,dateKeys:q.dateKeys,dateLabel:q.label,requestedMinutes:effectiveMinutes,timeMode:effectiveTimeMode,partOfDay:q.partOfDay,lastTopic:'movie'});
    // Multi-intención: "¿cuánto cuesta y a qué hora es X?" se responde
    // con sesiones + precio en el mismo mensaje, sin obligar a repreguntar.
    const secondary=conversationTurn.secondaryIntents||[];
    const extraText=secondary.includes('prices')||intent==='prices'
      ? truncate(priceCategoryText('tickets'),600)
      : secondary.includes('parking')
        ? '🚗 *Parking:* 3 horas gratis con su entrada (validación en taquilla/caja).'
        : '';
    return sendMovieDetails(to, movie, {dateKeys:q.dateKeys,requestedMinutes:effectiveMinutes,timeMode:effectiveTimeMode,partOfDay:q.partOfDay,notice:dateCorrection,extraText});
  }

  if (intent === 'showtimes' || dateQuery.explicit || requestedMinutes != null) {
    const q=effectiveDate.dateKeys?.length?effectiveDate:{dateKeys:[canaryDateKey(Date.now())],label:'hoy',explicit:false,partOfDay:null};
    return sendMovieList(to, { requestedMinutes: effectiveMinutes, timeMode:effectiveTimeMode, dateQuery: q, partOfDay: q.partOfDay, notice: dateCorrection });
  }
  if (intent === 'live') return sendLive(to);
  if (intent === 'prices') return sendPricesMenu(to);
  if (intent === 'combos') {
    const value = priceCategoryText('combos');
    if (config.whatsappCostSaver) return sendWhatsAppText(to, value);
    await sendWhatsAppText(to, value);
    return sendPricesMenu(to);
  }
  if (intent === 'parking') {
    if(/\b(?:donde|ubicacion|direccion|como llegar)\b/.test(normalizeCasualQuery(text))) {
      const c=cinemaConfig();
      return sendWhatsAppText(to,`📍 *Cines Zentral Center*\nAvda. Antonio Domínguez, 5\n38660 Playa de las Américas · Arona · Tenerife\n\n🚗 *Parking:* 3 horas gratis con su entrada de cine (validación en taquilla). Entrada del parking: C. Noelia Afonso Cabrera.\n\n📞 ${c?.business?.phone||'600 907 823'}`);
    }
    return sendInfo(to, 'parking');
  }
  if (intent === 'contact') {
    const c=cinemaConfig();
    return sendWhatsAppText(to,`☎️ *Contacto Zentral Center*\n📞 ${c?.business?.phone||'600 907 823'}\n✉️ ${c?.business?.customerServiceEmail||'atencionalcliente.cine@cinezentralcenter.com'}\n🌐 ${c?.business?.website||config.website}`);
  }
  if (intent === 'hours') return sendOpeningAnswer(to, effectiveDate);
  if (intent === 'location') {
    if(/\b(?:parking|aparcamiento|aparcar|coche)\b/.test(normalizeCasualQuery(text))) {
      const c=cinemaConfig();
      return sendWhatsAppText(to,`📍 *Cines Zentral Center*\nAvda. Antonio Domínguez, 5\n38660 Playa de las Américas · Arona · Tenerife\n\n🚗 *Parking:* 3 horas gratis con su entrada de cine (validación en taquilla). Entrada del parking: C. Noelia Afonso Cabrera.\n\n📞 ${c?.business?.phone||'600 907 823'}`);
    }
    return sendInfo(to, 'location');
  }
  if (intent === 'home') { await clearConversationContext(to); return sendHome(to, { triggerId: options.triggerId || null }); }

  // Fallback IA opcional (solo si el cine configuró su clave): responde
  // con datos oficiales acotados. Si no hay IA, falla o el guard la
  // bloquea, seguimos con el comportamiento determinista de siempre.
  const aiAnswer = await askZentralAi({ to, text, history: getSameDayChatHistory(to) });
  if (aiAnswer) {
    return sendWhatsAppButtons(to, aiAnswer, [
      { id: 'menu:showtimes', title: '🎞️ Cartelera' },
      { id: 'human:request', title: '👤 Hablar con personal' }
    ]);
  }

  await recordKnowledgeGap(text,'unknown');
  if((memory.unknownStreak||0)>=2) {
    return sendWhatsAppButtons(to, 'Perdone, sigo sin entenderlo bien y no quiero inventarle una respuesta. Se lo dejo anotado al personal; si pulsa «Hablar con personal» le atienden directamente con esta misma conversación.', [
      { id: 'human:request', title: '👤 Hablar con personal' },
      { id: 'menu:showtimes', title: '🎞️ Cartelera' },
      { id: 'menu:prices', title: '💶 Precios' }
    ]);
  }
  return sendWhatsAppButtons(to, 'Eso no lo tengo confirmado y prefiero no inventarlo. Se lo dejo anotado al personal para que lo revisen; mientras tanto puedo ayudarle con cartelera, horarios, precios o cumpleaños, o pasarle ahora con el personal.', [
    { id: 'human:request', title: '👤 Hablar con personal' },
    { id: 'menu:showtimes', title: '🎞️ Cartelera' },
    { id: 'menu:prices', title: '💶 Precios' }
  ]);
}

async function handleAction(to, actionId, name, options = {}) {
  await ensureFreshCinema();
  if (!actionId || actionId === 'menu:home') { await clearConversationContext(to); return sendHome(to, { triggerId: options.triggerId || null }); }
  if (actionId === 'human:request') return requestHumanHandoff(to, name);
  if (actionId === 'human:return') return returnToBot(to);
  if (actionId === 'menu:showtimes') { await updateConversationContext(to,{dateKeys:[canaryDateKey(Date.now())],dateLabel:'hoy',requestedMinutes:null,timeMode:null,partOfDay:null,lastTopic:'showtimes',lastMovieKey:null}); return sendMovieList(to,{dateQuery:{dateKeys:[canaryDateKey(Date.now())],label:'hoy',explicit:false,partOfDay:null}}); }
  if (actionId === 'menu:allmovies') { await updateConversationContext(to,{dateKeys:[],dateLabel:'',requestedMinutes:null,timeMode:null,partOfDay:null,lastTopic:'movies',lastMovieKey:null}); return sendAllMovies(to); }
  if (actionId === 'menu:prices') return sendPricesMenu(to);
  if (actionId === 'menu:info') return sendInfoMenu(to);
  if (actionId === 'menu:live') return sendLive(to);
  if (actionId.startsWith('price:')) {
    const category = actionId.slice('price:'.length);
    const text = priceCategoryText(category);
    if (config.whatsappCostSaver) return sendWhatsAppText(to, text);
    await sendWhatsAppText(to, text);
    return sendWhatsAppButtons(to, '¿Quieres consultar otra cosa?', [
      { id: 'menu:prices', title: '💶 Más precios' },
      { id: 'menu:showtimes', title: '🎞️ Cartelera' },
      { id: 'menu:home', title: '🏠 Menú' }
    ]);
  }
  if (actionId === 'birthday:watch') {
    const ctx = conversationContext(to);
    const plan = ctx.birthdayPlan || {};
    if (!plan.dateKeys?.length) return sendWhatsAppText(to, '¿Para qué fecha sería el cumpleaños? En cuanto me la diga le dejo el aviso puesto.');
    return confirmBirthdayWatch(to, plan, name);
  }
  if (actionId === 'birthday:unwatch') {
    const cancelled = await cancelBirthdayWatches(to);
    return sendWhatsAppText(to, cancelled
      ? '🔕 Aviso cancelado. Si más adelante quiere mirar el cumpleaños, escríbame y lo retomamos donde lo dejamos.'
      : 'No tenías ningún aviso de cumpleaños activo.');
  }
  if (actionId === 'info:birthdays') {
    const ctx = conversationContext(to);
    return sendBirthdayConversation(to, 'cumpleaños', { ctx });
  }
  if (actionId.startsWith('info:')) return sendInfo(to, actionId.slice('info:'.length));
  if (actionId.startsWith('movie:')) {
    const key = actionId.slice('movie:'.length);
    const movie = cinemaLive().movies.find(item => item.key === key);
    if (!movie) return sendMovieList(to);

    const ctx = conversationContext(to);
    if (ctx.birthdayPlan?.active && ctx.birthdayPlan?.awaitingMovieSelection) {
      const birthdayPlan = { ...ctx.birthdayPlan, awaitingMovieSelection: false };
      await updateConversationContext(to, { birthdayPlan, lastTopic: 'birthdays' });
      return sendBirthdayConversation(to, movie.title, {
        ctx: { ...ctx, birthdayPlan },
        movie,
        dateQuery: birthdayPlan.dateKeys?.length ? {
          dateKeys: birthdayPlan.dateKeys,
          label: birthdayPlan.dateLabel || '',
          explicit: true,
          partOfDay: null
        } : null,
        requestedMinutes: birthdayPlan.requestedMinutes ?? null
      });
    }

    return sendMovieDetails(to, movie);
  }
  if (actionId.startsWith('session:')) {
    const id = actionId.slice('session:'.length);
    const session = cinemaLive().sessions.find(item => item.id === id);
    return session ? sendSessionPurchase(to, session) : sendMovieList(to);
  }
  if (actionId.startsWith('trailer:')) {
    const key = actionId.slice('trailer:'.length);
    const movie = cinemaLive().movies.find(item => item.key === key);
    return movie ? sendTrailer(to, movie) : sendMovieList(to);
  }
  if (actionId.startsWith('follow:')) {
    const key = actionId.slice('follow:'.length);
    const movie = cinemaLive().movies.find(item => item.key === key);
    if (!movie || !config.whatsappFollowEnabled) return sendMovieList(to);
    const following = await toggleWhatsAppFollowing(to, key);
    return sendWhatsAppText(to, following
      ? `🔔 Te avisaré de cambios *reales* en las próximas sesiones de *${movie.title}*. No te avisaré porque una sesión simplemente haya empezado o terminado.`
      : `🔕 Has dejado de recibir avisos de *${movie.title}*.`);
  }
  return sendHome(to, { triggerId: options.triggerId || null });
}


function getContactHandoff(to) {
  return getStore().whatsapp?.contacts?.[to]?.handoff || null;
}

async function setContactHandoff(to, patch) {
  await mutate(state => {
    state.whatsapp ||= { processedMessageIds: [], contacts: {}, followers: {} };
    state.whatsapp.contacts ||= {};
    state.whatsapp.contacts[to] ||= {};
    const current = state.whatsapp.contacts[to].handoff || {};
    state.whatsapp.contacts[to].handoff = { ...current, ...patch, updatedAt: new Date().toISOString() };
  });
}

function formatWhatsAppPhone(to) {
  const digits = String(to || '').replace(/\D/g, '');
  return digits ? `+${digits}` : String(to || '');
}

async function appendHandoffTranscript(to, entry) {
  await mutate(state => {
    state.whatsapp ||= { processedMessageIds: [], contacts: {}, followers: {} };
    state.whatsapp.contacts ||= {};
    state.whatsapp.contacts[to] ||= {};
    state.whatsapp.contacts[to].handoff ||= {};
    state.whatsapp.contacts[to].handoff.transcript ||= [];
    state.whatsapp.contacts[to].handoff.transcript.push({
      role: entry.role || 'system',
      authorName: entry.authorName || '',
      authorId: entry.authorId || '',
      text: String(entry.text || ''),
      at: entry.at || new Date().toISOString(),
      attachments: Array.isArray(entry.attachments) ? entry.attachments : []
    });
    if (state.whatsapp.contacts[to].handoff.transcript.length > 1000) {
      state.whatsapp.contacts[to].handoff.transcript = state.whatsapp.contacts[to].handoff.transcript.slice(-1000);
    }
  });
}

function handoffControls(channelId) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`wa:accept:${channelId}`).setLabel('Atender').setEmoji('👤').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`wa:close:${channelId}`).setLabel('Finalizar / devolver al bot').setEmoji('🤖').setStyle(ButtonStyle.Secondary)
  );
}

async function getHandoffChannel(to) {
  const handoff = getContactHandoff(to);
  if (!discordClient || !handoff?.channelId) return null;
  return discordClient.channels.fetch(handoff.channelId).catch(() => null);
}

async function createHandoffChannel(to, name = '', firstText = '', caseData = null) {
  if (!discordClient) throw new Error('Discord todavía no está disponible para Human Handoff');
  const guild = discordClient.guilds.cache.get(config.guildId);
  if (!guild) throw new Error('No encuentro el servidor de Discord para Human Handoff');

  const existing = await getHandoffChannel(to);
  if (existing) return existing;

  const ticketNumber = await nextTicketNumber('whatsapp');
  const staffRole = guild.roles.cache.find(role => role.name === 'Zentral Staff');
  const staffCategory = guild.channels.cache.find(channel => channel.type === ChannelType.GuildCategory && channel.name === '🔒 STAFF');
  const suffix = String(to).slice(-4) || 'cliente';
  const safeName = normalizeText(name || 'cliente').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 28) || 'cliente';
  const phone = formatWhatsAppPhone(to);
  const topicBits = [
    `Ticket ${ticketLabel(ticketNumber)}`,
    'WhatsApp',
    caseData?.category || 'ATENCIÓN PERSONAL',
    name || 'Cliente',
    phone
  ].filter(Boolean);
  const channel = await guild.channels.create({
    name: `wa-${String(ticketNumber).padStart(4, '0')}-${safeName}-${suffix}`.slice(0, 90),
    type: ChannelType.GuildText,
    parent: staffCategory?.id,
    topic: topicBits.join(' · ').slice(0, 1024),
    permissionOverwrites: [
      { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
      ...(staffRole ? [{ id: staffRole.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ManageMessages] }] : [])
    ]
  });

  const requestedAt = new Date().toISOString();
  const dayHistory = getSameDayChatHistory(to, requestedAt);
  const transcript = dayHistory.map(item => ({
    role: item.role === 'assistant' ? 'assistant' : item.role,
    authorName: item.authorName || (item.role === 'customer' ? name || 'Cliente' : 'Zentral'),
    authorId: item.authorId || (item.role === 'customer' ? String(to) : ''),
    text: item.text,
    at: item.at,
    attachments: []
  }));
  if (firstText && !transcript.some(item => normalizeText(item.text) === normalizeText(firstText))) {
    transcript.push({
      role: 'system',
      authorName: 'Contexto del ticket',
      authorId: '',
      text: firstText,
      at: requestedAt,
      attachments: []
    });
  }
  await setContactHandoff(to, { status: 'waiting', channelId: channel.id, ticketNumber, requestedAt, transcript, caseData });

  const priorityIcon = caseData?.priority === 'high' ? '🔴' : caseData?.priority === 'medium' ? '🟠' : '🟢';
  const caseLines = caseData ? [
    `${priorityIcon} **Prioridad:** ${String(caseData.priority || 'normal').toUpperCase()}`,
    `🏷️ **Tipo:** ${caseData.category || 'ATENCIÓN PERSONAL'}`,
    caseData.movieTitle ? `🎬 **Película:** ${caseData.movieTitle}` : null,
    caseData.dateLabel ? `📅 **Fecha:** ${caseData.dateLabel}` : null,
    caseData.requestedTime ? `🕒 **Hora mencionada:** ${caseData.requestedTime}` : null,
    Number.isFinite(caseData.amount) ? `💶 **Importe mencionado:** ${money(caseData.amount)}` : null,
    caseData.email ? `✉️ **Email:** ${caseData.email}` : null,
    caseData.orderRef ? `🧾 **Referencia:** ${caseData.orderRef}` : null,
    caseData.confidence != null ? `🧠 **Confianza de clasificación:** ${Math.round(caseData.confidence * 100)}%` : null,
    caseData.sentiment === 'upset' ? '😠 **Tono detectado:** cliente molesto' : null
  ].filter(Boolean).join('\n') : '';

  await channel.send({
    allowedMentions: { parse: [] },
    content: `📲 **Ticket ${ticketLabel(ticketNumber)} · WhatsApp**\n\n👤 **Cliente:** ${name || 'Sin nombre'}\n📱 **Número completo:** ${phone}\n${caseLines ? `${caseLines}\n` : ''}${firstText ? `💬 **Contexto al abrir:** ${truncate(firstText, 1500)}\n` : ''}\nEl asistente automático está **pausado solo para este cliente**. Cualquier mensaje que escriba el staff en este canal se enviará a WhatsApp.\n\nAl cerrar, se generará un **transcript HTML** que incluirá también el contexto de hoy.`,
    components: [handoffControls(channel.id)]
  });

  if (dayHistory.length) {
    const historyText = formatSameDayHistoryForDiscord(dayHistory);
    const chunks = splitDiscordHistory(historyText);
    for (let i = 0; i < chunks.length; i++) {
      const title = i === 0 ? `🕘 **Historial de WhatsApp de hoy (${dayHistory.length} mensajes)**\n` : '🕘 **Historial (continuación)**\n';
      await channel.send({ content: `${title}${chunks[i]}`, allowedMentions: { parse: [] } });
    }
  } else {
    await channel.send('🕘 **Historial de WhatsApp de hoy:** no había mensajes previos guardados antes de abrir el ticket.');
  }
  return channel;
}

async function requestHumanHandoff(to, name = '', firstText = '', meta = {}) {
  if (!config.whatsappHumanHandoffEnabled) {
    return sendWhatsAppButtons(to, '👤 La atención con personal no está disponible desde el asistente en este momento.', [{ id: 'menu:home', title: '🏠 Menú' }]);
  }
  const current = getContactHandoff(to);
  if (current?.status === 'waiting' || current?.status === 'active') {
    return sendWhatsAppButtons(to, current.status === 'active'
      ? 'Ya estás hablando con nuestro personal. Puede seguir escribiendo por aquí.'
      : 'Ya he avisado al personal del cine. Puede seguir escribiendo mientras esperas.', [
      { id: 'human:return', title: '↩️ Volver' }
    ]);
  }
  try {
    const ctx = conversationContext(to);
    const movie = meta.movie || (ctx.lastMovieKey ? cinemaLive().movies.find(item => item.key === ctx.lastMovieKey) : null);
    const caseData = meta.caseData || buildHandoffCase({
      rawText:firstText,
      intent:meta.intent || ctx.lastIntent || 'human',
      name,
      phone:formatWhatsAppPhone(to),
      ctx,
      movie,
      confidence:meta.confidence ?? ctx.confidence ?? null
    });
    await mutate(state=>{
      state.whatsapp ||= { processedMessageIds: [], contacts: {}, followers: {} };
      state.whatsapp.analytics ||= { totalTurns:0, intents:{}, lowConfidence:0, urgent:0, upset:0, handoffs:0, startedAt:new Date().toISOString() };
      state.whatsapp.analytics.handoffs=Number(state.whatsapp.analytics.handoffs||0)+1;
    });
    await createHandoffChannel(to, name, firstText, caseData);
    return sendWhatsAppButtons(to, 'Ya he avisado al personal de Zentral Center. Puede seguir escribiendo por aquí; mientras le atienden no se enviarán respuestas automáticas.', [
      { id: 'human:return', title: '↩️ Volver' }
    ]);
  } catch (error) {
    safeLogError('[WHATSAPP HANDOFF]', error);
    return sendWhatsAppButtons(to, '⚠️ Ahora mismo no he podido avisar al personal. Puede seguir escribiendo por aquí o intentarlo de nuevo en unos minutos.', [
      { id: 'menu:home', title: '🏠 Menú' },
      { id: 'human:request', title: '👤 Reintentar' }
    ]);
  }
}

async function returnToBot(to, { notify = true, closedBy = '' } = {}) {
  const handoff = getContactHandoff(to);
  const channel = await getHandoffChannel(to);
  const closedAt = new Date().toISOString();
  const contact = getStore().whatsapp?.contacts?.[to] || {};
  const ticketNumber = handoff?.ticketNumber || await nextTicketNumber('whatsapp');
  let handledBy = '';
  if (discordClient && handoff?.acceptedBy) {
    const staffUser = await discordClient.users.fetch(handoff.acceptedBy).catch(() => null);
    handledBy = staffUser?.globalName || staffUser?.username || '';
  }
  if (!handledBy && closedBy && discordClient) {
    const staffUser = await discordClient.users.fetch(closedBy).catch(() => null);
    handledBy = staffUser?.globalName || staffUser?.username || '';
  }

  let transcript = null;
  let transcriptSent = false;
  try {
    transcript = await writeTranscript({
      ticketNumber,
      source: 'WhatsApp',
      customerName: contact.name || 'Cliente WhatsApp',
      customerId: String(to),
      phone: formatWhatsAppPhone(to),
      openedAt: handoff?.requestedAt || contact.lastInboundAt,
      closedAt,
      handledBy,
      messages: handoff?.transcript || []
    });

    const guild = discordClient?.guilds?.cache?.get(config.guildId);
    const log = guild?.channels?.cache?.find(c => c.name === NAMES.channels.ticketlog && c.isTextBased());
    if (log) {
      await log.send({
        allowedMentions: { parse: [] },
        content: `🗂️ **Ticket ${ticketLabel(ticketNumber)} cerrado** · WhatsApp\n👤 ${contact.name || 'Cliente'}\n📱 ${formatWhatsAppPhone(to)}\n${handledBy ? `👨‍💼 Atendido por: ${handledBy}\n` : ''}📄 Transcript HTML archivado.`,
        files: [{ attachment: transcript.filePath, name: transcript.filename }]
      }).catch(() => {});
    }

    const share = await createTranscriptShare({
      ticketNumber,
      source: 'whatsapp',
      filePath: transcript.filePath,
      filename: transcript.filename
    });
    // Espera unos segundos a que el Quick Tunnel publique su origen si todavía
    // está terminando de arrancar. Nunca enviamos el HTML como text/plain: en
    // iPhone/WhatsApp eso muestra el código crudo en vez de una página web.
    const publicUrl = await waitForTranscriptShareUrl(share.token, config.whatsappAutoTunnel ? 12000 : 1500);

    await archiveTranscriptRecord({
      source: 'whatsapp', ticketNumber, phone: formatWhatsAppPhone(to), customerName: contact.name || '',
      openedAt: handoff?.requestedAt || contact.lastInboundAt, closedAt, filePath: transcript.filePath,
      closedBy: closedBy || handoff?.acceptedBy || '', shareToken: share.token, publicUrl
    });

    if (notify) {
      // No se envía al cliente la URL del túnel/transcript: es un enlace
      // interno temporal y expone infraestructura. Solo confirmación.
      transcriptSent = await sendWhatsAppText(
        to,
        `✅ Atención finalizada · Ticket ${ticketLabel(ticketNumber)}. Gracias por escribirnos; si necesita algo más, aquí estamos.`,
        { previewUrl: false }
      ).then(() => true).catch(error => {
        safeLogError('[WHATSAPP HANDOFF CLOSE]', error);
        return false;
      });
    }
  } catch (error) {
    safeLogError('[WHATSAPP TRANSCRIPT]', error);
  }

  await setContactHandoff(to, { status: 'bot', channelId: null, closedAt, transcriptFile: transcript?.filePath || null });
  if (channel?.isTextBased()) {
    await channel.send(`🤖 Atención finalizada. Ticket ${ticketLabel(ticketNumber)} cerrado${transcript ? ' y transcript generado' : ''}.`).catch(() => {});
    setTimeout(() => channel.delete('Atención WhatsApp finalizada').catch(() => {}), 6000).unref?.();
  }

  // Si el enlace web no pudo publicarse, confirmamos igualmente el cierre sin
  // adjuntar un archivo de texto crudo al cliente.
  if (notify && !transcriptSent) {
    await sendWhatsAppText(to, `✅ La atención con el personal ha finalizado. Si necesita otra cosa, puede seguir escribiendo por aquí.`).catch(() => {});
  }
  return transcript;
}

async function forwardInboundToStaff(inbound) {
  const channel = await getHandoffChannel(inbound.to);
  if (!channel?.isTextBased()) {
    await setContactHandoff(inbound.to, { status: 'bot', channelId: null });
    return false;
  }
  const text = inbound.text != null ? inbound.text : (inbound.actionId ? `[Opción pulsada: ${inbound.actionId}]` : `[Mensaje ${inbound.messageType || 'no textual'}]`);
  await appendHandoffTranscript(inbound.to, {
    role: 'customer', authorName: inbound.name || 'Cliente', authorId: String(inbound.to), text: text || '[mensaje]', at: new Date().toISOString()
  });
  await channel.send({ content: `📲 **${inbound.name || 'Cliente'}:** ${truncate(text || '[mensaje]', 1800)}`, allowedMentions: { parse: [] } });
  return true;
}

export function attachWhatsAppDiscordClient(client) {
  discordClient = client || null;
}

export async function handleWhatsAppDiscordMessage(message) {
  if (!message?.guild || message.author?.bot) return false;
  const contacts = getStore().whatsapp?.contacts || {};
  const pair = Object.entries(contacts).find(([, contact]) => contact?.handoff?.channelId === message.channelId && ['waiting', 'active'].includes(contact?.handoff?.status));
  if (!pair) return false;
  const [to, contact] = pair;
  const attachmentUrls = [...(message.attachments?.values?.() || [])].map(item => item.url).filter(Boolean);
  const body = [message.content?.trim(), ...attachmentUrls].filter(Boolean).join('\n');
  if (!body) return true;

  if (contact.handoff.status === 'waiting') {
    // Si el primer gesto del personal ya es una respuesta real, no mandamos antes
    // otro mensaje de “te están atendiendo”: ahorra un mensaje facturable.
    await setContactHandoff(to, { status: 'active', acceptedBy: message.author.id, acceptedAt: new Date().toISOString() });
  }
  const staffName = message.member?.displayName || message.author.globalName || message.author.username || 'Zentral Staff';
  await sendWhatsAppText(to, body, { historyRole:'staff', historyAuthorName:staffName, historyAuthorId:message.author.id });
  await appendHandoffTranscript(to, {
    role: 'staff', authorName: staffName,
    authorId: message.author.id, text: message.content?.trim() || '', at: new Date().toISOString(),
    attachments: [...(message.attachments?.values?.() || [])].map(item => ({ name: item.name || 'archivo', url: item.url }))
  });
  await message.react('✅').catch(() => {});
  return true;
}

export async function handleWhatsAppDiscordInteraction(interaction) {
  if (!interaction?.isButton?.() || !interaction.customId?.startsWith('wa:')) return false;

  // Discord exige reconocer cada interacción en unos pocos segundos. Hacemos el ACK
  // ANTES de tocar disco, WhatsApp/Meta o generar transcripts para evitar 10062.
  const ageMs = Date.now() - Number(interaction.createdTimestamp || Date.now());
  try {
    if (!interaction.deferred && !interaction.replied) {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    }
  } catch (error) {
    // Si Discord ya considera caducada la interacción, no dejamos que el error
    // escale al handler global ni generamos una segunda respuesta imposible.
    if (error?.code === 10062) {
      console.warn(`[WHATSAPP INTERACTION] Interacción caducada antes del ACK (${ageMs} ms): ${interaction.customId}`);
      return true;
    }
    throw error;
  }

  const respond = content => interaction.editReply({ content }).catch(error => {
    if (error?.code !== 10062) safeLogError('[WHATSAPP INTERACTION REPLY]', error);
  });

  const [, action, channelId] = interaction.customId.split(':');
  if (interaction.channelId !== channelId) {
    await respond('Este control ya no corresponde a esta conversación.');
    return true;
  }
  const contacts = getStore().whatsapp?.contacts || {};
  const pair = Object.entries(contacts).find(([, contact]) => contact?.handoff?.channelId === channelId);
  if (!pair) {
    await respond('Esta atención ya está cerrada.');
    return true;
  }
  const [to] = pair;
  if (action === 'accept') {
    await setContactHandoff(to, { status: 'active', acceptedBy: interaction.user.id, acceptedAt: new Date().toISOString() });
    await sendWhatsAppText(to, '👤 Un miembro del personal de Zentral Center ya está atendiendo su consulta.').catch(error => safeLogError('[WHATSAPP HANDOFF ACCEPT]', error));
    await respond('✅ Atención asignada. Escribe normalmente en este canal y se enviará al cliente por WhatsApp.');
    return true;
  }
  if (action === 'close') {
    // Contestamos primero al botón y después hacemos el cierre/transcript, que puede tardar.
    await respond('⏳ Cerrando la atención y preparando el transcript…');
    await returnToBot(to, { closedBy: interaction.user.id }).catch(error => safeLogError('[WHATSAPP HANDOFF CLOSE]', error));
    await interaction.editReply({ content: '✅ Atención finalizada. El cliente vuelve al bot y el transcript ha sido procesado.' }).catch(error => {
      if (error?.code !== 10062) safeLogError('[WHATSAPP INTERACTION CLOSE REPLY]', error);
    });
    return true;
  }
  await respond('Este control ya no está disponible.');
  return true;
}

export function shouldFlushPendingAlertsForInbound(inbound = {}) {
  if (inbound?.actionId) return false;
  const t=normalizeText(inbound?.text || '').replace(/[!?.,;:]+$/g,'').trim();
  if(!t) return false;
  // Los avisos pendientes nunca deben interrumpir una intención real como
  // “hola, quiero hacer un cumpleaños…”. Se muestran al saludar sin más o
  // cuando el cliente los pide expresamente.
  if(/^(?:hola+|buenas+|buenos dias|buenas tardes|buenas noches|hey|ey|holi|saludos)$/.test(t)) return true;
  if(/^(?:avisos|mis avisos|avisos pendientes|notificaciones|mis notificaciones|novedades de mis peliculas|novedades de mis películas)$/.test(t)) return true;
  return false;
}

function extractInbound(value, message) {
  const name = value?.contacts?.find(contact => contact.wa_id === message.from)?.profile?.name || '';
  const classified = classifyWhatsAppInbound(message);
  return {
    to: message.from,
    messageId: message.id,
    name,
    text: classified.text,
    actionId: classified.actionId,
    historyText: classified.historyText,
    messageType: message.type,
    kind: classified.kind,
    ignoreReason: classified.reason || '',
    timestamp: message.timestamp
  };
}

async function flushPendingAlerts(to) {
  const pending = getStore().whatsapp?.contacts?.[to]?.pendingAlerts || [];
  if (!pending.length) return false;
  const unique = [];
  const seen = new Set();
  for (const item of [...pending].reverse()) {
    const key = `${item.key}|${item.body}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
    if (unique.length >= 3) break;
  }
  unique.reverse();
  await mutate(state => {
    if (state.whatsapp?.contacts?.[to]) state.whatsapp.contacts[to].pendingAlerts = [];
  });
  const body = ['🔔 *Avisos pendientes de sus películas*', ...unique.map(item => `\n${item.body}`)].join('\n');
  return sendWhatsAppText(to, body, { previewUrl: false }).then(() => true).catch(error => {
    safeLogError('[WHATSAPP PENDING ALERTS]', error);
    return false;
  });
}

async function rememberContact(to, name) {
  await mutate(state => {
    state.whatsapp ||= { processedMessageIds: [], contacts: {}, followers: {} };
    state.whatsapp.contacts ||= {};
    state.whatsapp.contacts[to] = {
      ...(state.whatsapp.contacts[to] || {}),
      name: name || state.whatsapp.contacts[to]?.name || '',
      lastInboundAt: new Date().toISOString()
    };
  });
}

/** Debounce por contacto para mensajes de texto partidos. */
export function createInboundTextDebouncer(delayMs, handler) {
  const pending=new Map();
  const flush=key=>{
    const row=pending.get(key); if(!row)return Promise.resolve();
    pending.delete(key); clearTimeout(row.timer);
    return Promise.resolve(handler(row.value)).catch(error=>safeLogError('[WHATSAPP DEBOUNCE]',error));
  };
  return {
    push(key,value,combine){
      if(!(delayMs>0)) return Promise.resolve(handler(value));
      const existing=pending.get(key);
      if(existing){ clearTimeout(existing.timer); existing.value=combine(existing.value,value); existing.timer=setTimeout(()=>flush(key),delayMs); existing.timer.unref?.(); return Promise.resolve(); }
      const row={value,timer:setTimeout(()=>flush(key),delayMs)}; row.timer.unref?.();
      pending.set(key,row); return Promise.resolve();
    },
    flush,
    pendingCount:()=>pending.size
  };
}
const inboundTextDebouncer=createInboundTextDebouncer(config.whatsappTextDebounceMs, async inbound=>{
  await handleNaturalText(inbound.to,inbound.text,inbound.name,{ triggerId: inbound.messageId || null });
  if(shouldFlushPendingAlertsForInbound(inbound)) await flushPendingAlerts(inbound.to);
});

export async function processWhatsAppWebhook(payload) {
  for (const status of summarizeWebhookStatuses(payload)) {
    if (status.status === 'failed' || status.errors.length) {
      console.error(`[WHATSAPP STATUS] entrega ${status.status} → ${status.to}`, status.errors);
    } else {
      console.log(`[WHATSAPP STATUS] ${status.status} → ${status.to}`);
    }
  }
  for (const entry of payload?.entry || []) {
    for (const change of entry?.changes || []) {
      const value = change?.value;
      for (const message of value?.messages || []) {
        const inbound = extractInbound(value, message);
        console.log(`[WHATSAPP IN] ${inbound.messageType || message?.type || 'mensaje'} de ${maskPhone(inbound.to)}`);
        if (!inbound.to || await alreadyProcessed(inbound.messageId)) {
          if (inbound.to) console.log(`[WHATSAPP IN] duplicado ignorado de ${maskPhone(inbound.to)}`);
          continue;
        }
        // v2.28 anti-saludos espontáneos: una re-entrega antigua de Meta
        // (tras cambiar webhook/túnel) no se procesa ni se responde,
        // aunque su wamid ya hubiera salido del dedupe.
        const age = inboundAgeDecision(inbound.timestamp);
        if (age.stale) {
          console.warn(`[WHATSAPP IN] mensaje antiguo descartado de ${maskPhone(inbound.to)}: tipo=${inbound.messageType || '?'} antigüedad=${Math.round(age.ageMinutes)} min (límite ${config.whatsappMaxInboundAgeMinutes})`);
          continue;
        }
        // Reacciones/stickers/sistema/no soportados: silencio total.
        // Antes caían en sendHome() y saludaban sin mensaje del cliente.
        if (inbound.kind === 'ignore') {
          console.log(`[WHATSAPP IN] tipo ignorado sin respuesta de ${maskPhone(inbound.to)}: ${inbound.messageType || '?'} (${inbound.ignoreReason || 'ignore'})`);
          continue;
        }
        await rememberContact(inbound.to, inbound.name);
        await appendDailyChatHistory(inbound.to, {
          role: 'customer',
          authorName: inbound.name || 'Cliente',
          authorId: String(inbound.to),
          text: inbound.historyText || inbound.text || `[Mensaje ${inbound.messageType || 'no textual'}]`,
          at: new Date().toISOString(),
          messageId: inbound.messageId || ''
        }).catch(error => safeLogError('[WHATSAPP HISTORY IN]', error));
        await markRead(inbound.messageId);
        try {
          const handoff = getContactHandoff(inbound.to);
          const wantsBotBack = inbound.actionId === 'human:return' || /(?:volver|regresar).*bot|asistente automatico|asistente automático/i.test(inbound.text || '');
          let botHandled = false;
          if (wantsBotBack) {
            await returnToBot(inbound.to);
            botHandled = true;
          } else if (handoff && ['waiting', 'active'].includes(handoff.status)) {
            await forwardInboundToStaff(inbound);
          } else if (inbound.actionId) {
            await handleAction(inbound.to, inbound.actionId, inbound.name, { triggerId: inbound.messageId || null });
            botHandled = true;
          } else if (inbound.kind === 'media') {
            // Audio/imagen/documento sin caption: aviso educado único
            // con cooldown, nunca el saludo genérico en bucle.
            await sendMediaNotice(inbound.to);
            botHandled = true;
          } else if (inbound.text != null) {
            // Texto partido en varios mensajes: se agrupa 2,5 s por contacto.
            // Botones/acciones y handoff con personal nunca se agrupan.
            await inboundTextDebouncer.push(inbound.to,{...inbound},(a,b)=>({...b,text:[a.text,b.text].filter(Boolean).join('\n')}));
            botHandled = false; // el flush hace handleNaturalText + avisos
          } else {
            // Inalcanzable con la clasificación v2.28 (ignore/media/text/
            // action cubren todo); si un tipo futuro llega aquí, silencio
            // antes que un saludo espontáneo.
            console.log(`[WHATSAPP IN] sin ruta de respuesta, ignorado de ${maskPhone(inbound.to)}: ${inbound.messageType || '?'}`);
            botHandled = false;
          }
          if (botHandled && shouldFlushPendingAlertsForInbound(inbound)) {
            await flushPendingAlerts(inbound.to);
          }
        } catch (error) {
          safeLogError('[WHATSAPP MESSAGE]', error);
          await sendWhatsAppText(inbound.to, '⚠️ Ha ocurrido un problema consultando la información. Inténtalo de nuevo en unos segundos.').catch(() => {});
        }
      }
    }
  }
}

function collectBody(req, max = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > max) {
        reject(new Error('Webhook body demasiado grande'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export function isTrustedTranscriptHost(host) {
  // Solo el Quick Tunnel propio puede fijar el origen público de los
  // transcripts. Antes se aceptaba cualquier x-forwarded-host: un
  // atacante podía envenenar el origen persistido con su dominio y
  // los enlaces de transcript enviados a clientes (con su token en
  // la ruta y su teléfono dentro) apuntaban al servidor del atacante.
  // Para un dominio propio usa TRANSCRIPT_PUBLIC_BASE_URL en .env.
  return /^[a-z0-9-]+\.trycloudflare\.com$/i.test(String(host || '').trim());
}

function capturePublicOrigin(req) {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const forwardedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  if (forwardedProto === 'https' && isTrustedTranscriptHost(forwardedHost)) {
    setTranscriptPublicOrigin(`https://${forwardedHost}`);
  }
}

function serveTranscript(token, download, req, res) {
  readTranscriptShare(token).then(share => {
    if (!share) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Transcript no encontrado');
      return;
    }
    const safeName = String(share.filename || 'Zentral_Transcript.html').replace(/["\r\n]/g, '');
    const encodedName = encodeURIComponent(safeName);
    res.writeHead(200, {
      // Mantenemos MIME HTML incluso al descargar. Content-Disposition=attachment
      // fuerza el guardado y evita fallos de algunos WebViews con octet-stream.
      'content-type': 'text/html; charset=utf-8',
      'content-length': String(share.buffer.length),
      'cache-control': 'private, no-store, max-age=0',
      'pragma': 'no-cache',
      'x-content-type-options': 'nosniff',
      'x-robots-tag': 'noindex, nofollow, noarchive',
      'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'none'; img-src data: https:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      'content-disposition': `${download ? 'attachment' : 'inline'}; filename="${safeName}"; filename*=UTF-8''${encodedName}`
    });
    if (req.method === 'HEAD') res.end(); else res.end(share.buffer);
  }).catch(error => {
    safeLogError('[TRANSCRIPT WEB]', error);
    if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Error cargando transcript');
  });
}

function handler(req, res) {
  capturePublicOrigin(req);
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const transcriptMatch = url.pathname.match(/^\/transcripts\/([A-Za-z0-9_-]{20,})(\/download)?$/);
  if ((req.method === 'GET' || req.method === 'HEAD') && transcriptMatch) {
    serveTranscript(transcriptMatch[1], Boolean(transcriptMatch[2]), req, res);
    return;
  }
  if (req.method === 'GET' && url.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, service: 'zentral-community-whatsapp', enabled: config.whatsappEnabled, configured: isConfigured() }));
    return;
  }
  if (url.pathname !== config.whatsappWebhookPath) {
    res.writeHead(404); res.end('Not found'); return;
  }
  if (req.method === 'GET') {
    const mode = url.searchParams.get('hub.mode');
    const token = url.searchParams.get('hub.verify_token');
    const challenge = url.searchParams.get('hub.challenge');
    const expectedToken = Buffer.from(String(config.whatsappVerifyToken || ''));
    const givenToken = Buffer.from(String(token || ''));
    const tokenOk = expectedToken.length > 0
      && givenToken.length === expectedToken.length
      && crypto.timingSafeEqual(givenToken, expectedToken);
    if (mode === 'subscribe' && tokenOk) {
      console.log('[WHATSAPP WEBHOOK] verificación GET de Meta OK');
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(challenge || '');
    } else {
      console.warn('[WHATSAPP WEBHOOK] verificación GET rechazada: modo o verify token no coinciden con el .env');
      res.writeHead(403); res.end('Forbidden');
    }
    return;
  }
  if (req.method === 'POST') {
    collectBody(req).then(raw => {
      if (!verifySignature(raw, req.headers['x-hub-signature-256'])) {
        // Si esto sale en consola, el WHATSAPP_APP_SECRET del .env no es el
        // de la app que envía el webhook (o falta): Meta entrega, pero el
        // bot descarta todo en silencio aparente.
        console.error('[WHATSAPP WEBHOOK] POST rechazado: firma no válida, revisa WHATSAPP_APP_SECRET');
        res.writeHead(401); res.end('Bad signature'); return;
      }
      console.log('[WHATSAPP WEBHOOK] POST recibido y firma OK');
      let payload;
      try { payload = JSON.parse(raw.toString('utf8')); }
      catch { res.writeHead(400); res.end('Bad JSON'); return; }
      // Meta espera un 200 rápido; procesamos la conversación después.
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('EVENT_RECEIVED');
      processWhatsAppWebhook(payload).catch(error => safeLogError('[WHATSAPP WEBHOOK]', error));
    }).catch(error => {
      safeLogError('[WHATSAPP BODY]', error);
      if (!res.headersSent) { res.writeHead(400); res.end('Bad request'); }
    });
    return;
  }
  res.writeHead(405); res.end('Method not allowed');
}

export async function startWhatsAppServer() {
  if (!config.whatsappEnabled) {
    console.log('[WHATSAPP] Desactivado (WHATSAPP_ENABLED=false).');
    return null;
  }
  if (server) return server;
  if (starting) return starting;
  starting = new Promise((resolve, reject) => {
    const instance = http.createServer(handler);
    instance.once('error', reject);
    instance.listen(config.whatsappPort, config.whatsappHost, () => {
      server = instance;
      starting = null;
      console.log(`[WHATSAPP] Webhook escuchando en http://${config.whatsappHost}:${config.whatsappPort}${config.whatsappWebhookPath}`);
      if (!isConfigured()) {
        console.warn('[WHATSAPP] Servidor activo, pero faltan credenciales. Revisa WHATSAPP_VERIFY_TOKEN, WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID y WHATSAPP_APP_SECRET (sin App Secret los webhooks se rechazan).');
      }
      resolve(instance);
    });
  });
  return starting;
}

export async function stopWhatsAppServer() {
  if (!server) return;
  const current = server;
  server = null;
  await new Promise(resolve => current.close(() => resolve()));
}

export function whatsappConfigStatus() {
  return {
    enabled: config.whatsappEnabled,
    configured: isConfigured(),
    webhookPath: config.whatsappWebhookPath,
    port: config.whatsappPort,
    apiVersion: config.whatsappApiVersion
  };
}
