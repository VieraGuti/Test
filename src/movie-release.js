import { config } from './config.js';
import { lookupOpenWebRelease } from './assistant/open-web-release.js';
import { normalizeText } from './utils.js';

const MONTHS = new Map([
  ['enero',1],['febrero',2],['marzo',3],['abril',4],['mayo',5],['junio',6],
  ['julio',7],['agosto',8],['septiembre',9],['setiembre',9],['octubre',10],['noviembre',11],['diciembre',12],
  ['january',1],['february',2],['march',3],['april',4],['may',5],['june',6],
  ['july',7],['august',8],['september',9],['october',10],['november',11],['december',12]
]);

const RELEASE_CACHE = new Map();

function cacheGet(key) {
  const row = RELEASE_CACHE.get(key);
  if (!row) return null;
  const maxAge = Math.max(1, Number(config.whatsappReleaseCacheMinutes || 720)) * 60_000;
  if (Date.now() - row.at > maxAge) {
    RELEASE_CACHE.delete(key);
    return null;
  }
  return row.value;
}

function cacheSet(key, value) {
  RELEASE_CACHE.set(key, { at: Date.now(), value });
  if (RELEASE_CACHE.size > 250) {
    const oldest = [...RELEASE_CACHE.entries()].sort((a,b)=>a[1].at-b[1].at).slice(0,50);
    for (const [k] of oldest) RELEASE_CACHE.delete(k);
  }
  return value;
}

function decodeHtml(input='') {
  return String(input)
    .replace(/&amp;/gi,'&')
    .replace(/&quot;/gi,'"')
    .replace(/&#39;|&apos;/gi,"'")
    .replace(/&lt;/gi,'<')
    .replace(/&gt;/gi,'>')
    .replace(/&nbsp;/gi,' ')
    .replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi,(_,n)=>String.fromCodePoint(parseInt(n,16)));
}

function visibleText(html='') {
  return decodeHtml(String(html))
    .replace(/<script[\s\S]*?<\/script>/gi,' ')
    .replace(/<style[\s\S]*?<\/style>/gi,' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi,' ')
    .replace(/<[^>]+>/g,' ')
    .replace(/\s+/g,' ')
    .trim();
}

function cleanTitleCandidate(value='') {
  return String(value)
    .replace(/^\s*[¿?¡!.,:;\-–—]+|[¿?¡!.,:;\-–—]+\s*$/g,'')
    .replace(/\b(?:en|para)\s+(?:el\s+)?(?:cine|zentral|cine zentral|zentral center)\b.*$/i,'')
    .replace(/\b(?:por\s+favor|porfa|xfa|gracias|pls|please)\b.*$/i,'')
    .replace(/\s+/g,' ')
    .trim();
}

/**
 * Detecta preguntas de fecha de estreno, incluso con lenguaje informal.
 * No se usa para "cuándo termina" / "cuándo acaba".
 */
export function looksLikeReleaseQuestion(rawText='') {
  const t = normalizeText(rawText)
    .replace(/\b(?:k|q)\b/g,'que')
    .replace(/\b(?:kuando|cuanddo|cuadno|cuandoo|kndo|qndo)\b/g,'cuando')
    .replace(/\b(?:pa)\b/g,'para')
    .replace(/\s+/g,' ')
    .trim();

  if (!t || /\b(?:termina|acaba|finaliza|dura)\b/.test(t)) return false;

  return Boolean(
    /\b(?:cuando|que dia|fecha)\b.{0,28}\b(?:sale|estrena|estrenan|estrenais|estrenáis|estreno|llega|ponen|echan|proyectan|proyecta|traen|tienen|tendra|tendran)\b/.test(t) ||
    /\b(?:para cuando|pa cuando)\b/.test(t) ||
    /\b(?:fecha de estreno|dia de estreno|estreno de|fecha para|fecha de)\b/.test(t) ||
    /\b(?:tienen|teneis|tenéis|hay|se sabe|sabeis|sabéis)\b.{0,18}\bfecha\b/.test(t) ||
    /\b(?:se sabe|sabeis|sabéis)\b.{0,18}\bcuando\b/.test(t) ||
    /\b(?:sale|estrena|llega)\b.{0,20}\b(?:cuando|que dia)\b/.test(t) ||
    /\b(?:vais a poner|van a poner|la vais a poner|la van a poner|cuando la ponen|va a salir)\b/.test(t)
  );
}


export function looksLikeBareMovieTitle(rawText='') {
  const raw = String(rawText || '').trim();
  if (!raw || raw.length > 90) return false;
  // Una pregunta con ¿...? casi nunca es un título suelto: "¿caben todos en
  // una sala?" o "¿puedo llevar la tarta?" se trataban como película.
  if (/^¿/.test(raw)) return false;
  const t = normalizeText(raw).replace(/[^a-z0-9 ]+/g,' ').replace(/\s+/g,' ').trim();
  const tokens = t.split(/\s+/).filter(Boolean);
  if (!tokens.length || tokens.length > 7) return false;
  if (!tokens.some(token=>token.length >= 3 || /\d/.test(token))) return false;
  if (/\b(?:que|cuando|cuanto|cuanta|cuantos|como|donde|hay|tienen|teneis|puedo|podemos|quiero|queria|preguntar|pregunta|duda|hola|buenas|gracias|si|no|vale|ayuda|menu|precio|precios|horario|horarios|cartelera|parking|cumpleanos|combo|combos|trailer|idioma|entrada|entradas|personal|cine|caben|cabe|todos|todas|sala|salas|bizcocho|tarta|pastel|globos|globo|pinata|decoracion|celiaca|celiaco|alergia|perro|piscina|gerente)\b/.test(t)) return false;
  // Preguntas en inglés y fragmentos conversacionales tampoco son títulos.
  if (/\b(?:what|when|where|how|much|many|do|does|did|you|your|have|has|the|is|are|can|could|tickets?|showing|showtimes?|subtitles?|english|last|today|tonight|please|thanks|hi|hello)\b/.test(t)) return false;
  if (/\b(?:queria|quería|pregunto|preguntar|decir|decirme|saber|se puede|puede|pueden|dejan|deja|llevar|traer|meter|entrar|salir|reservar|comprar|cambiar|devolver)\b/.test(t)) return false;
  // QA en vivo v2.29: «Jajaaa», «Eres retrasado?» y «Y comida?» se buscaron
  // como películas. Risas, insultos, acuses y seguimientos «y + sustantivo
  // del dominio» nunca son títulos.
  if (/^(?:(?:ja|je|ji|jo|ju|ha|he|hi|ho|hu)+[aeiou]*|xd+|lol|lmao)$/.test(t.replace(/ /g,''))) return false;
  if (/^(?:ok|vale|ah vale|ah ok|bueno|claro|perfecto|genial|bien|entendido|listo)$/.test(t)) return false;
  if (/\b(?:retrasad\w*|tont\w*|inutil\w*|idiota\w*|imbecil\w*|estupid\w*|subnormal\w*|gilipollas|mierda|asco|basura|incompetente\w*|eres|sois)\b/.test(t)) return false;
  if (/^(?:y|e)\s+(?:la\s+|el\s+|las\s+|los\s+)?(?:comida|bebida|bebidas|palomitas|cotufas|refresco|refrescos|agua|cerveza|snacks?|chuches|golosinas|merienda|tarta|pastel|bizcocho|parking|aparcamiento|precio|precios|entradas?|bar|taquilla)$/.test(t)) return false;
  if (/\b(?:comida|bebida|bebidas|palomitas|cotufas|refrescos?|merienda|chuches|golosinas|snacks?)\b/.test(t)) return false;
  // Sin señal clara de título (mayúscula inicial en alguna palabra de
  // contenido, dígito de secuela o varias palabras de contenido), una
  // frase corta en minúsculas es conversación, no una película.
  const rawWords = raw.replace(/[¿?¡!.,;:]+/g,' ').split(/\s+/).filter(Boolean);
  const hasCapitalized = rawWords.some(w => /^[A-ZÁÉÍÓÚÑ]/.test(w) && w.length >= 3);
  const hasDigit = /\d/.test(raw);
  const contentTokens = tokens.filter(token => token.length >= 3);
  if (!hasCapitalized && !hasDigit && contentTokens.length < 3) return false;
  return /\?$/.test(raw) || tokens.length <= 4;
}

/**
 * Extrae el título de una pregunta como:
 * - "¿cuándo sale Shrek 5?"
 * - "pa cuando Avatar 4"
 * - "Zootrópolis 2 cuando se estrena"
 * - "fecha de estreno de Pepe"
 */
export function extractReleaseTitle(rawText='', { fallback='', allowBare=false } = {}) {
  const raw = String(rawText || '').trim();
  if (!raw) return cleanTitleCandidate(fallback);

  const patterns = [
    /(?:cuando|cuándo|kuando|kndo|qndo|cuadno)\s+(?:sale|se\s+estrena|estrenan|estrenais|estrenáis|estrena|llega|la\s+ponen|ponen|echan|proyectan|traen)\s+(?:la\s+)?(?:peli(?:cula)?\s+)?(.+)$/i,
    /(?:se\s+sabe|sabeis|sabéis)\s+(?:ya\s+)?(?:cuando|cuándo)\s+(?:sale|se\s+estrena|estrena|llega|ponen)?\s*(.+)$/i,
    /(?:tienen|teneis|tenéis|hay)\s+(?:ya\s+)?fecha\s+(?:para|de)\s+(.+)$/i,
    /(?:ya\s+)?se\s+sabe\s+fecha\s+(?:para|de)\s+(.+)$/i,
    /(?:que|qué|q|k)\s+d[ií]a\s+(?:sale|se\s+estrena|estrenan|estrena|llega|ponen|echan|proyectan)\s+(?:la\s+)?(?:peli(?:cula)?\s+)?(.+)$/i,
    /(?:para|pa)\s+cuando\s+(?:sale\s+|estrenan\s+|ponen\s+)?(?:la\s+)?(?:peli(?:cula)?\s+)?(.+)$/i,
    /fecha\s+(?:de\s+)?estreno\s+(?:de\s+)?(.+)$/i,
    /estreno\s+de\s+(.+)$/i,
    /^(.+?)\s+(?:cuando|cuándo|kuando|kndo)\s+(?:sale|se\s+estrena|estrena|llega|la\s+ponen|ponen|echan|proyectan)\s*\??$/i,
    /^(.+?)\s+(?:para|pa)\s+cuando\s*\??$/i
  ];

  for (const re of patterns) {
    const m = raw.match(re);
    if (m?.[1]) {
      const value = cleanTitleCandidate(m[1]);
      if (value) return value;
    }
  }

  // En un flujo ya centrado en estrenos, una respuesta corta puede ser solo el título.
  if (fallback || allowBare) {
    const stripped = cleanTitleCandidate(raw);
    // A numeric reply after a list is a selection/year hint, never a new movie title.
    // Keeping the previous title here is a second safety net behind the dialogue manager.
    if (/^\d{1,4}$/.test(stripped)) return cleanTitleCandidate(fallback);
    if (stripped && stripped.length <= 100 && !looksLikeReleaseQuestion(stripped) && (fallback || looksLikeBareMovieTitle(raw))) return stripped;
  }

  return cleanTitleCandidate(fallback);
}

function titleTokens(title='') {
  return normalizeText(title)
    .replace(/[^a-z0-9 ]+/g,' ')
    .split(/\s+/)
    .filter(token => token.length >= 2 && !['la','el','los','las','de','del','y','en','una','un'].includes(token));
}

function titleSimilarity(a='', b='') {
  const aa = normalizeText(a).replace(/[^a-z0-9 ]+/g,' ').trim();
  const bb = normalizeText(b).replace(/[^a-z0-9 ]+/g,' ').trim();
  if (!aa || !bb) return 0;
  if (aa === bb) return 100;
  if (aa.includes(bb) || bb.includes(aa)) return 88;
  const at = titleTokens(aa);
  const bt = titleTokens(bb);
  if (!at.length || !bt.length) return 0;
  let matched = 0;
  for (const token of at) if (bt.includes(token)) matched++;
  return Math.round((matched / Math.max(at.length, bt.length)) * 80);
}

function parseDateCandidate(raw='') {
  const text = normalizeText(raw).replace(/\s+/g,' ');
  let m = text.match(/\b(\d{1,2})\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)(?:\s+de)?\s+(20\d{2})\b/);
  if (m) return { year:Number(m[3]), month:MONTHS.get(m[2]), day:Number(m[1]), precision:11 };
  m = text.match(/\b(\d{1,2})[\/-](\d{1,2})[\/-](20\d{2})\b/);
  if (m) return { year:Number(m[3]), month:Number(m[2]), day:Number(m[1]), precision:11 };
  m = text.match(/\b(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\s+(?:de\s+)?(20\d{2})\b/);
  if (m) return { year:Number(m[2]), month:MONTHS.get(m[1]), day:1, precision:10 };
  return null;
}

function dateIso(parts) {
  if (!parts || !parts.year || !parts.month) return null;
  const day = parts.day || 1;
  const d = new Date(Date.UTC(parts.year, parts.month - 1, day, 12));
  if (d.getUTCFullYear() !== parts.year || d.getUTCMonth() + 1 !== parts.month || d.getUTCDate() !== day) return null;
  return d.toISOString();
}

export function formatReleaseDate(value, precision=11) {
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return '';
  if (precision <= 9) return String(d.getUTCFullYear());
  if (precision === 10) {
    return new Intl.DateTimeFormat('es-ES',{month:'long',year:'numeric',timeZone:'UTC'}).format(d);
  }
  return new Intl.DateTimeFormat('es-ES',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).format(d);
}

async function fetchText(url, fetchImpl=fetch) {
  const response = await fetchImpl(url, {
    headers: {
      'user-agent': 'ZentralCommunityBot/2.15.7 (+cinezentralcenter.com)',
      'accept-language': 'es-ES,es;q=0.9,en;q=0.7'
    },
    signal: AbortSignal.timeout(Math.max(1500, Number(config.whatsappReleaseLookupTimeoutMs || 9000)))
  });
  if (!response?.ok) throw new Error(`HTTP ${response?.status || 0}`);
  return response.text();
}

function internalLinks(html, baseUrl, title) {
  const base = new URL(baseUrl);
  const rows = [];
  const seen = new Set();
  const re = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(String(html)))) {
    let href;
    try { href = new URL(decodeHtml(m[1]), base); } catch { continue; }
    if (href.origin !== base.origin) continue;
    const label = visibleText(m[2]);
    const score = titleSimilarity(label, title);
    if (score < 62) continue;
    href.hash = '';
    const key = href.toString();
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({ url:key, label, score });
  }
  return rows.sort((a,b)=>b.score-a.score).slice(0,5);
}

function dateNearTitle(text, title) {
  const norm = normalizeText(text);
  const normTitle = normalizeText(title);
  const tokens = titleTokens(title);
  let index = normTitle ? norm.indexOf(normTitle) : -1;
  if (index < 0 && tokens.length) index = norm.indexOf(tokens[0]);
  if (index < 0) return null;
  const snippet = norm.slice(Math.max(0,index-450), Math.min(norm.length,index+900));
  if (!/\b(?:estreno|proximo|próximo|desde|disponible|sesiones|cartelera|fecha)\b/.test(snippet)) return null;
  const parts = parseDateCandidate(snippet);
  if (!parts) return null;
  const iso = dateIso(parts);
  return iso ? { iso, precision:parts.precision, snippet } : null;
}

/**
 * Primero mira la web propia del cine. No inventa una fecha por encontrar el título:
 * solo devuelve fecha si aparece cerca de lenguaje de estreno/programación.
 */
export async function lookupOfficialCinemaWebsite(title, { fetchImpl=fetch, website=config.website } = {}) {
  const cacheKey = `official:${normalizeText(title)}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;
  if (!config.whatsappReleaseWebLookup || !title) return cacheSet(cacheKey,{ found:false, date:null, source:'zentral-web', checked:false });

  const base = new URL(website || 'https://cinezentralcenter.com/');
  const pages = [
    new URL('/portfolio-category/proximo-estreno/', base).toString(),
    new URL(`/?s=${encodeURIComponent(title)}`, base).toString(),
    base.toString()
  ];

  let found = false;
  let sourceUrl = null;
  let pageStatus = null;
  let date = null;
  let precision = null;
  const candidateLinks = [];

  const pageResults = await Promise.all(pages.map(async url => {
    try { return { url, html: await fetchText(url, fetchImpl) }; }
    catch { return { url, html:null }; }
  }));

  for (const {url,html} of pageResults) {
    if (!html) continue;
    const text = visibleText(html);
    const norm = normalizeText(text);
    const tokens = titleTokens(title);
    const enoughTokens = tokens.length ? tokens.filter(token=>norm.includes(token)).length / tokens.length >= 0.75 : false;
    const exact = normalizeText(title).length >= 3 && norm.includes(normalizeText(title));
    if (exact || enoughTokens) {
      found = true;
      sourceUrl ||= url;
      if (/proximo estreno|próximo estreno/.test(norm)) pageStatus ||= 'upcoming';
      const nearby = dateNearTitle(text, title);
      if (nearby && !date) {
        date = nearby.iso;
        precision = nearby.precision;
        sourceUrl = url;
      }
    }
    candidateLinks.push(...internalLinks(html, base, title));
  }

  const uniqueCandidates = [...new Map(candidateLinks.map(row=>[row.url,row])).values()].slice(0,3);
  const candidateResults = await Promise.all(uniqueCandidates.map(async candidate => {
    try { return { candidate, html:await fetchText(candidate.url,fetchImpl) }; }
    catch { return { candidate, html:null }; }
  }));

  for (const {candidate,html} of candidateResults) {
    if (!html) continue;
    const text = visibleText(html);
    const norm = normalizeText(text);
    if (titleSimilarity(candidate.label,title) >= 62 || titleTokens(title).every(token=>norm.includes(token))) {
      found = true;
      sourceUrl = candidate.url;
      if (/proximo estreno|próximo estreno/.test(norm)) pageStatus ||= 'upcoming';
      const nearby = dateNearTitle(text,title);
      if (nearby && !date) {
        date = nearby.iso;
        precision = nearby.precision;
      }
    }
  }

  return cacheSet(cacheKey, {
    found,
    date,
    precision,
    status: pageStatus,
    source:'zentral-web',
    sourceName:'Web de Zentral Center',
    sourceUrl,
    checked:true
  });
}

function wikidataTimeParts(value) {
  const time = value?.time;
  if (!time) return null;
  const m = String(time).match(/^([+-])(\d{4,})-(\d{2})-(\d{2})T/);
  if (!m || m[1] === '-') return null;
  const year = Number(m[2]);
  const month = Math.max(1, Number(m[3]) || 1);
  const day = Math.max(1, Number(m[4]) || 1);
  const precision = Number(value?.precision || 11);
  const iso = dateIso({year,month,day});
  return iso ? { iso, precision, year, month, day } : null;
}

function claimEntityIds(claims=[]) {
  return claims.map(claim=>claim?.mainsnak?.datavalue?.value?.id).filter(Boolean);
}

function qualifierEntityIds(claim, property) {
  return (claim?.qualifiers?.[property] || []).map(snak=>snak?.datavalue?.value?.id).filter(Boolean);
}

function filmishDescription(value='') {
  const t = normalizeText(value);
  return /\b(?:pelicula|film|movie|largometraje|cortometraje|documental|animated film|television film|feature film)\b/.test(t);
}

function isFilmEntity(searchRow, entity) {
  const desc = searchRow?.description || entity?.descriptions?.es?.value || entity?.descriptions?.en?.value || '';
  const instanceIds = claimEntityIds(entity?.claims?.P31 || []);
  // Q11424 = film. The textual fallback covers common subclasses returned by Wikidata
  // whose P31 is more specific (animated film, documentary film, television film...).
  return instanceIds.includes('Q11424') || filmishDescription(desc);
}

function releaseSearchHints(title='') {
  const raw = String(title || '').trim();
  const year = raw.match(/\b(19\d{2}|20\d{2}|21\d{2})\b/)?.[1] || null;
  const wantsNewest = /\b(?:nueva|nuevo|ultima|última|ultimo|último|proxima|próxima|proximo|próximo|new|latest)\b/i.test(raw);
  let base = raw
    .replace(/[?,!]+$/g,'')
    .replace(/\b(?:la|el)?\s*(?:nueva|nuevo|ultima|última|ultimo|último|proxima|próxima|proximo|próximo)\b/gi,' ')
    .replace(/\b(?:pelicula|película|peli|movie|film)\b/gi,' ')
    .replace(/\s+/g,' ')
    .trim();
  if (!base) base = raw;
  const queries = [...new Set([
    raw,
    `${base} película`,
    `${base} film`,
    base
  ].map(x=>x.trim()).filter(Boolean))];
  return { raw, base, year:year ? Number(year) : null, wantsNewest, queries };
}

async function fetchJson(url, fetchImpl=fetch) {
  const response = await fetchImpl(url, {
    headers: {
      'user-agent':'ZentralCommunityBot/2.15.7 (+cinezentralcenter.com)',
      'accept-language':'es-ES,es;q=0.9,en;q=0.7'
    },
    signal: AbortSignal.timeout(Math.max(1500, Number(config.whatsappReleaseLookupTimeoutMs || 9000)))
  });
  if (!response?.ok) throw new Error(`HTTP ${response?.status || 0}`);
  return response.json();
}

async function wikidataSearch(title, language, fetchImpl) {
  const u = new URL('https://www.wikidata.org/w/api.php');
  u.searchParams.set('action','wbsearchentities');
  u.searchParams.set('search',title);
  u.searchParams.set('language',language);
  u.searchParams.set('uselang',language);
  u.searchParams.set('type','item');
  u.searchParams.set('limit','8');
  u.searchParams.set('format','json');
  u.searchParams.set('origin','*');
  const data = await fetchJson(u,fetchImpl);
  return Array.isArray(data?.search) ? data.search : [];
}

async function wikidataEntities(ids, fetchImpl) {
  if (!ids.length) return {};
  const u = new URL('https://www.wikidata.org/w/api.php');
  u.searchParams.set('action','wbgetentities');
  u.searchParams.set('ids',ids.join('|'));
  u.searchParams.set('props','claims|labels|descriptions|sitelinks');
  u.searchParams.set('languages','es|en');
  u.searchParams.set('format','json');
  u.searchParams.set('origin','*');
  const data = await fetchJson(u,fetchImpl);
  return data?.entities || {};
}

function candidateScore(searchRow, entity, title, hints=releaseSearchHints(title)) {
  const label = searchRow?.label || entity?.labels?.es?.value || entity?.labels?.en?.value || '';
  const desc = searchRow?.description || entity?.descriptions?.es?.value || entity?.descriptions?.en?.value || '';
  if (!isFilmEntity(searchRow, entity)) return -999;
  let score = Math.max(titleSimilarity(label,title), titleSimilarity(label,hints.base));
  if (filmishDescription(desc)) score += 35;
  const instanceIds = claimEntityIds(entity?.claims?.P31 || []);
  if (instanceIds.includes('Q11424')) score += 45; // film
  if ((entity?.claims?.P577 || []).length) score += 20; // publication/release date
  if (hints.year && normalizeText(`${label} ${desc}`).includes(String(hints.year))) score += 45;
  return score;
}

function releaseClaims(entity, now=Date.now()) {
  const rows = [];
  for (const claim of entity?.claims?.P577 || []) {
    const value = claim?.mainsnak?.datavalue?.value;
    const parts = wikidataTimeParts(value);
    if (!parts) continue;
    const places = qualifierEntityIds(claim,'P291');
    const spain = places.includes('Q29');
    const future = new Date(parts.iso).getTime() >= now - 86400000;
    let score = 0;
    if (spain) score += 120;
    if (future) score += 40;
    if (parts.precision >= 11) score += 20;
    else if (parts.precision === 10) score += 10;
    if (claim?.rank === 'preferred') score += 8;
    rows.push({ ...parts, spain, future, score });
  }
  return rows.sort((a,b)=>b.score-a.score || new Date(a.iso)-new Date(b.iso));
}

/**
 * Fallback externo sin claves privadas: Wikidata/MediaWiki.
 * Si hay varias películas igual de plausibles no elige una al azar.
 */
export async function lookupInternetRelease(title, { fetchImpl=fetch, now=Date.now() } = {}) {
  const cacheKey = `internet:${normalizeText(title)}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;
  if (!config.whatsappReleaseInternetLookup || !title) return cacheSet(cacheKey,{ found:false, checked:false, source:'internet' });

  try {
    const hints = releaseSearchHints(title);
    const raw = [];

    // Search as cinema, not as a generic knowledge-base query. This prevents results
    // such as albums, songs, manga or videogames from entering the candidate list.
    const jobs=[];
    for (const query of hints.queries.slice(0,3)) {
      for (const lang of ['es','en']) jobs.push(wikidataSearch(query,lang,fetchImpl).catch(()=>[]));
    }
    const languageResults = await Promise.all(jobs);
    for (const rows of languageResults) {
      for (const row of rows) if (!raw.some(existing=>existing.id===row.id)) raw.push(row);
    }
    if (!raw.length) return cacheSet(cacheKey,{ found:false, checked:true, source:'wikidata' });

    const entities = await wikidataEntities(raw.slice(0,20).map(row=>row.id),fetchImpl);
    const ranked = raw.slice(0,20).map(row=>({
      row,
      entity:entities[row.id],
      score:candidateScore(row,entities[row.id],title,hints)
    }))
      .filter(x=>x.entity && isFilmEntity(x.row,x.entity) && x.score >= 55)
      .sort((a,b)=>b.score-a.score);

    if (!ranked.length) return cacheSet(cacheKey,{ found:false, checked:true, source:'wikidata' });

    const withDates = ranked.map(candidate=>{
      const releases=releaseClaims(candidate.entity,now);
      let release=releases[0] || null;
      if (hints.year) {
        const sameYear=releases.find(r=>r.year===hints.year);
        if (sameYear) release=sameYear;
      }
      let selectionScore=candidate.score;
      if (release?.future) selectionScore += hints.wantsNewest ? 90 : 30;
      if (release && hints.year && release.year===hints.year) selectionScore += 100;
      if (release?.spain) selectionScore += 25;
      return { ...candidate, releases, release, selectionScore };
    }).filter(candidate=>candidate.release);

    withDates.sort((a,b)=>{
      if (b.selectionScore!==a.selectionScore) return b.selectionScore-a.selectionScore;
      // “la nueva” should prefer an upcoming/recent film, not the oldest work with the same name.
      if (hints.wantsNewest) {
        const af=a.release?.future ? new Date(a.release.iso).getTime() : -Infinity;
        const bf=b.release?.future ? new Date(b.release.iso).getTime() : -Infinity;
        if (af!==bf) return bf-af;
      }
      return b.score-a.score;
    });

    if (!withDates.length) {
      const best = ranked[0];
      return cacheSet(cacheKey,{
        found:true,
        date:null,
        ambiguous:false,
        title:best.row.label || title,
        description:best.row.description || '',
        source:'wikidata',
        sourceName:'Wikidata',
        sourceUrl:`https://www.wikidata.org/wiki/${best.row.id}`,
        checked:true
      });
    }

    const first = withDates[0];
    const second = withDates[1];
    const clearlyNewest = hints.wantsNewest && first.release?.future && (!second || !second.release?.future || first.selectionScore >= second.selectionScore + 10);
    if (second && !clearlyNewest && first.selectionScore < second.selectionScore + 10 && first.row.id !== second.row.id) {
      return cacheSet(cacheKey,{
        found:false,
        ambiguous:true,
        candidates:withDates.slice(0,5).map(candidate=>({
          id:candidate.row.id,
          title:candidate.row.label || '',
          description:candidate.row.description || '',
          date:candidate.release?.iso || null,
          precision:candidate.release?.precision || null,
          year:candidate.release?.year || null,
          spainSpecific:Boolean(candidate.release?.spain),
          future:Boolean(candidate.release?.future),
          source:'wikidata',
          sourceName:'Wikidata',
          sourceUrl:`https://www.wikidata.org/wiki/${candidate.row.id}`
        })),
        source:'wikidata',
        checked:true
      });
    }

    const release = first.release;
    const entity = first.entity;
    const esWiki = entity?.sitelinks?.eswiki?.title;
    const enWiki = entity?.sitelinks?.enwiki?.title;
    const sourceUrl = esWiki
      ? `https://es.wikipedia.org/wiki/${encodeURIComponent(esWiki.replace(/ /g,'_'))}`
      : enWiki
        ? `https://en.wikipedia.org/wiki/${encodeURIComponent(enWiki.replace(/ /g,'_'))}`
        : `https://www.wikidata.org/wiki/${first.row.id}`;

    return cacheSet(cacheKey,{
      found:true,
      ambiguous:false,
      id:first.row.id,
      title:first.row.label || entity?.labels?.es?.value || entity?.labels?.en?.value || title,
      description:first.row.description || entity?.descriptions?.es?.value || entity?.descriptions?.en?.value || '',
      date:release.iso,
      precision:release.precision,
      spainSpecific:release.spain,
      future:release.future,
      source:'wikidata',
      sourceName:esWiki || enWiki ? 'Wikipedia / Wikidata' : 'Wikidata',
      sourceUrl,
      checked:true
    });
  } catch (error) {
    return cacheSet(cacheKey,{
      found:false,
      checked:false,
      source:'wikidata',
      error:String(error?.message || error)
    });
  }
}

export async function resolveMovieRelease(title, options={}) {
  const official = await lookupOfficialCinemaWebsite(title,options);
  if (official?.date) return { title, official, internet:null, best:{...official, scope:'cinema'} };

  // Real web search aimed at cinema/Spain comes before generic knowledge bases.
  const openWeb = await lookupOpenWebRelease(title,options);
  if (openWeb?.date) return { title, official, internet:openWeb, best:{...openWeb,scope:'internet'} };
  if (openWeb?.ambiguous) return { title, official, internet:openWeb, best:openWeb };

  const wikidata = await lookupInternetRelease(title,options);
  return { title, official, internet:wikidata, best:wikidata?.date ? {...wikidata,scope:'internet'} : official?.found ? {...official,scope:'cinema'} : wikidata };
}
