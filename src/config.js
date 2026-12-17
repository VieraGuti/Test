import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..');
const bool = (v, fallback=false) => v == null ? fallback : ['1','true','yes','on'].includes(String(v).toLowerCase());
const num = (v, fallback) => Number.isFinite(Number(v)) ? Number(v) : fallback;
const csv = (v, fallback=[]) => String(v ?? '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean).length ? String(v ?? '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean) : fallback;
const normalizeWhatsappHost = (value) => {
  const raw = String(value ?? '').trim().replace(/^["']|["']$/g, '');
  if (!raw || raw === ':' || raw === '[::]' || raw === 'localhost') return '0.0.0.0';
  if (raw === '::') return '::';
  return raw;
};

export const config = {
  token: process.env.DISCORD_TOKEN || '',
  guildId: process.env.GUILD_ID || '',
  autoSetup: bool(process.env.AUTO_SETUP, true),
  cinemaDataUrl: process.env.CINEMA_DATA_URL || '',
  kinetikeCine: process.env.KINETIKE_CINE || 'ZENTRALCENTER',
  kinetikeBase: process.env.KINETIKE_BASE || 'https://kinetike.com:83/views/',
  cinemaRefreshMinutes: num(process.env.CINEMA_REFRESH_MINUTES, 15),
  kinetikeUrl: process.env.KINETIKE_URL || 'https://kinetike.com:83/views/init.aspx?cine=ZENTRALCENTER',
  kinetikeSyncDays: Math.max(1, Math.min(10, num(process.env.KINETIKE_SYNC_DAYS, 7))),
  kinetikeBrowserChannel: process.env.KINETIKE_BROWSER_CHANNEL || 'chrome',
  website: process.env.CINEMA_WEBSITE || 'https://cinezentralcenter.com/',
  // Nuevo widget público de cinezentralcenter.com: metadatos y contador de butacas libres.
  zentralWidgetEnabled: bool(process.env.ZENTRAL_WIDGET_ENABLED, true),
  zentralWidgetBrowserFallback: bool(process.env.ZENTRAL_WIDGET_BROWSER_FALLBACK, true),
  zentralWidgetTimeoutMs: Math.max(1500, num(process.env.ZENTRAL_WIDGET_TIMEOUT_MS, 10000)),
  deleteLinks: bool(process.env.DELETE_LINKS, true),
  deleteDiscordInvites: bool(process.env.DELETE_DISCORD_INVITES, true),
  allowedDomains: csv(process.env.ALLOWED_DOMAINS, ['cinezentralcenter.com','kinetike.com','youtube.com','youtu.be','imdb.com']),
  antiSpamEnabled: bool(process.env.ANTI_SPAM_ENABLED, true),
  antiSpoilerEnabled: bool(process.env.ANTI_SPOILER_ENABLED ?? process.env.SPOILER_FILTER_ENABLED, true),
  moderationChannel: process.env.MODERATION_CHANNEL || 'cine-charla',
  spoilerContextEnabled: bool(process.env.SPOILER_CONTEXT_ENABLED, true),
  spoilerContextSeconds: Math.max(30, num(process.env.SPOILER_CONTEXT_SECONDS, num(process.env.SPOILER_CONTEXT_MINUTES, 5) * 60)),
  capsFilterEnabled: bool(process.env.CAPS_FILTER_ENABLED, true),
  capsMinLength: Math.max(5, num(process.env.CAPS_MIN_LENGTH, 20)),
  capsMaxPercent: Math.max(50, Math.min(100, num(process.env.CAPS_MAX_PERCENT, 80))),
  spamMaxMessages: Math.max(2, num(process.env.SPAM_MAX_MESSAGES, 5)),
  spamWindowSeconds: Math.max(2, num(process.env.SPAM_WINDOW_SECONDS, 7)),
  maxMentions: Math.max(1, num(process.env.MAX_MENTIONS, 5)),
  autoTimeoutAfter: num(process.env.AUTO_TIMEOUT_AFTER, 0),
  modLogChannel: process.env.MOD_LOG_CHANNEL || 'registro-moderacion',
  notifyNewMovies: bool(process.env.NOTIFY_NEW_MOVIES, true),
  notifySessionChanges: bool(process.env.NOTIFY_SESSION_CHANGES, true),
  livePanelRefreshSeconds: Math.max(15, num(process.env.LIVE_PANEL_REFRESH_SECONDS, 45)),
  onlineSalesCutoffMinutes: Math.max(0, num(process.env.ONLINE_SALES_CUTOFF_MINUTES, 30)),

  // Salas temporales de tráiler. El bot NO hace screen-share ni pulsa Play:
  // crea el canal y publica el reproductor/enlace de YouTube tras entrar.
  trailerRoomsEnabled: bool(process.env.TRAILER_ROOMS_ENABLED, true),
  trailerSearchEnabled: bool(process.env.TRAILER_SEARCH_ENABLED, true),
  trailerLanguage: process.env.TRAILER_LANGUAGE || 'es-ES',
  trailerRequireCastellano: bool(process.env.TRAILER_REQUIRE_CASTELLANO, true),
  trailerRoomMaxPerUser: Math.max(1, num(process.env.TRAILER_ROOM_MAX_PER_USER, 1)),
  trailerRoomUserLimit: Math.max(1, Math.min(10, num(process.env.TRAILER_ROOM_USER_LIMIT, 5))),
  trailerRoomInviteMaxAgeSeconds: Math.max(60, num(process.env.TRAILER_ROOM_INVITE_MAX_AGE_SECONDS, 600)),
  trailerAutostartDelaySeconds: Math.max(0, num(process.env.TRAILER_AUTOSTART_DELAY_SECONDS, 3)),
  trailerRoomEmptyDeleteSeconds: Math.max(5, num(process.env.TRAILER_ROOM_EMPTY_DELETE_SECONDS, 30)),
  trailerRoomMaxLifetimeMinutes: Math.max(3, num(process.env.TRAILER_ROOM_MAX_LIFETIME_MINUTES, 15)),
  trailerRoomEndGraceSeconds: Math.max(0, num(process.env.TRAILER_ROOM_END_GRACE_SECONDS, 15)),
  trailerDefaultDurationSeconds: Math.max(30, num(process.env.TRAILER_DEFAULT_DURATION_SECONDS, 180)),

  // WhatsApp Business Platform / Cloud API (Meta oficial).
  whatsappEnabled: bool(process.env.WHATSAPP_ENABLED, false),
  whatsappHost: normalizeWhatsappHost(process.env.WHATSAPP_HOST),
  whatsappPort: Math.max(1, Math.min(65535, num(process.env.WHATSAPP_PORT, 8790))),
  whatsappWebhookPath: process.env.WHATSAPP_WEBHOOK_PATH || '/webhooks/whatsapp',
  whatsappVerifyToken: process.env.WHATSAPP_VERIFY_TOKEN || '',
  whatsappAccessToken: process.env.WHATSAPP_ACCESS_TOKEN || '',
  whatsappPhoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || '',
  whatsappBusinessAccountId: process.env.WHATSAPP_BUSINESS_ACCOUNT_ID || '',
  whatsappAppSecret: process.env.WHATSAPP_APP_SECRET || '',
  whatsappApiVersion: process.env.WHATSAPP_API_VERSION || 'v26.0',
  whatsappMarkRead: bool(process.env.WHATSAPP_MARK_READ, true),
  whatsappTypingIndicator: bool(process.env.WHATSAPP_TYPING_INDICATOR, true),
  whatsappFollowEnabled: bool(process.env.WHATSAPP_FOLLOW_ENABLED, true),
  whatsappCostSaver: bool(process.env.WHATSAPP_COST_SAVER, true),
  whatsappCinemaMaxAgeMinutes: Math.max(1, num(process.env.WHATSAPP_CINEMA_MAX_AGE_MINUTES, 5)),
  whatsappHumanHandoffEnabled: bool(process.env.WHATSAPP_HUMAN_HANDOFF_ENABLED, true),
  // Agrupa mensajes de texto partidos ("hola" / "quería preguntar" / …)
  // durante unos segundos antes de procesarlos como una sola consulta.
  whatsappTextDebounceMs: Math.max(0, Math.min(8000, num(process.env.WHATSAPP_TEXT_DEBOUNCE_MS, 2500))),
  // Anti-saludos espontáneos (v2.28): Meta puede re-entregar mensajes
  // antiguos tras cambios de webhook/túnel. Un mensaje entrante con más
  // de X minutos de antigüedad (message.timestamp) se descarta sin
  // responder. 0 desactiva el filtro. Cooldowns para no repetir el
  // saludo ni el aviso de "no puedo escuchar audios" en bucle.
  whatsappMaxInboundAgeMinutes: Math.max(0, Math.min(1440, num(process.env.WHATSAPP_MAX_INBOUND_AGE_MINUTES, 15))),
  whatsappGreetingCooldownMinutes: Math.max(0, Math.min(1440, num(process.env.WHATSAPP_GREETING_COOLDOWN_MINUTES, 10))),
  whatsappMediaNoticeCooldownMinutes: Math.max(0, Math.min(1440, num(process.env.WHATSAPP_MEDIA_NOTICE_COOLDOWN_MINUTES, 30))),

  // Preguntas tipo “¿cuándo sale X?”: primero web de Zentral y después
  // fuente externa sin claves privadas (Wikidata/MediaWiki) si aquí aún no hay fecha.
  whatsappReleaseWebLookup: bool(process.env.WHATSAPP_RELEASE_WEB_LOOKUP, true),
  whatsappReleaseInternetLookup: bool(process.env.WHATSAPP_RELEASE_INTERNET_LOOKUP, true),
  whatsappReleaseCacheMinutes: Math.max(5, num(process.env.WHATSAPP_RELEASE_CACHE_MINUTES, 720)),
  whatsappReleaseLookupTimeoutMs: Math.max(1500, num(process.env.WHATSAPP_RELEASE_LOOKUP_TIMEOUT_MS, 9000)),

  // Movie Knowledge Engine: datos de película separados de la programación del cine.
  // TMDB es opcional; sin clave el motor usa Wikidata/Wikipedia como fallback.
  movieKnowledgeEnabled: bool(process.env.MOVIE_KNOWLEDGE_ENABLED, true),
  movieKnowledgeCacheMinutes: Math.max(5, num(process.env.MOVIE_KNOWLEDGE_CACHE_MINUTES, 720)),
  movieKnowledgeTimeoutMs: Math.max(1500, num(process.env.MOVIE_KNOWLEDGE_TIMEOUT_MS, 9000)),
  tmdbApiKey: process.env.TMDB_API_KEY || '',
  tmdbReadToken: process.env.TMDB_API_READ_TOKEN || process.env.TMDB_READ_TOKEN || '',

  // Desarrollo local: arranca cloudflared Quick Tunnel junto con el bot y
  // actualiza automáticamente el callback de Meta cuando cambia la URL.
  whatsappAutoTunnel: bool(process.env.WHATSAPP_AUTO_TUNNEL, true),
  whatsappAutoUpdateMetaWebhook: bool(process.env.WHATSAPP_AUTO_UPDATE_META_WEBHOOK, true),
  whatsappTunnelRestartSeconds: Math.max(3, num(process.env.WHATSAPP_TUNNEL_RESTART_SECONDS, 8)),
  whatsappTunnelAutoInstall: bool(process.env.WHATSAPP_TUNNEL_AUTO_INSTALL, true),
  cloudflaredPath: process.env.CLOUDFLARED_PATH || '',

  transcriptPublicBaseUrl: process.env.TRANSCRIPT_PUBLIC_BASE_URL || process.env.WHATSAPP_PUBLIC_BASE_URL || '',

  // IA generativa OPCIONAL para WhatsApp (solo fallback cuando el motor
  // determinista no entiende; nunca sustituye cartelera/precios reales).
  // Compatible con cualquier API estilo OpenAI: OpenAI, Groq, OpenRouter,
  // DeepSeek u Ollama local (http://127.0.0.1:11434/v1).
  // La clave es del cine y vive solo en su .env; sin clave, desactivada.
  zentralAiEnabled: bool(process.env.ZENTRAL_AI_ENABLED, false),
  zentralAiApiKey: process.env.ZENTRAL_AI_API_KEY || '',
  zentralAiBaseUrl: (process.env.ZENTRAL_AI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, ''),
  zentralAiModel: process.env.ZENTRAL_AI_MODEL || 'gpt-4o-mini',
  zentralAiTimeoutMs: Math.max(2000, num(process.env.ZENTRAL_AI_TIMEOUT_MS, 12000)),
  zentralAiMaxPerContactHour: Math.max(1, num(process.env.ZENTRAL_AI_MAX_PER_CONTACT_HOUR, 10)),
  zentralAiMaxPerDay: Math.max(1, num(process.env.ZENTRAL_AI_MAX_PER_DAY, 300)),
  // V2.32 failover: claves por proveedor ZENTRAL_AI_<PROVEEDOR>_<n> en el
  // .env del servidor (ver src/assistant/llm.js). Este objeto solo existe
  // para inyectar claves falsas en tests; en producción se lee process.env.
  zentralAiProviderKeys: {},
};

export function validateConfig() {
  const missing = [];
  if (!config.token) missing.push('DISCORD_TOKEN');
  if (!config.guildId) missing.push('GUILD_ID');
  if (missing.length) throw new Error(`Faltan variables en .env: ${missing.join(', ')}`);
}
