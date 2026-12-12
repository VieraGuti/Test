import { config } from '../../config.js';
import { normalizeText } from '../../utils.js';

async function fetchJson(url, fetchImpl=fetch) {
  const response=await fetchImpl(url,{
    headers:{
      'user-agent':'ZentralCommunityBot/2.17 (+cinezentralcenter.com)',
      'accept-language':'es-ES,es;q=0.9,en;q=0.7'
    },
    signal:AbortSignal.timeout(Math.max(1500,Number(config.movieKnowledgeTimeoutMs||9000)))
  });
  if(!response?.ok)throw new Error(`Wikipedia HTTP ${response?.status||0}`);
  return response.json();
}

async function fetchExtract(title, lang='es', { introOnly=false, fetchImpl=fetch }={}) {
  if(!title)return null;
  const u=new URL(`https://${lang}.wikipedia.org/w/api.php`);
  u.searchParams.set('action','query');
  u.searchParams.set('prop','extracts');
  u.searchParams.set('explaintext','1');
  if(introOnly)u.searchParams.set('exintro','1');
  u.searchParams.set('redirects','1');
  u.searchParams.set('titles',title);
  u.searchParams.set('format','json');
  u.searchParams.set('origin','*');
  const data=await fetchJson(u,fetchImpl);
  const pages=Object.values(data?.query?.pages||{});
  const page=pages.find(row=>row && !row.missing);
  if(!page)return null;
  return {title:page.title||title,extract:String(page.extract||'').trim(),url:`https://${lang}.wikipedia.org/wiki/${encodeURIComponent(String(page.title||title).replace(/ /g,'_'))}`};
}

export async function fetchWikipediaIntro(wiki={},{fetchImpl=fetch}={}) {
  const order=[];
  if(wiki?.es)order.push(['es',wiki.es]);
  if(wiki?.en)order.push(['en',wiki.en]);
  for(const [lang,title] of order) {
    try {
      const row=await fetchExtract(title,lang,{introOnly:true,fetchImpl});
      if(row?.extract)return {...row,lang};
    } catch {}
  }
  return null;
}

const POST_CREDITS_PATTERNS = [
  /\bescena(?:s)?\s+(?:post|pos)[ -]?cr[eé]ditos\b/i,
  /\bescena(?:s)?\s+(?:durante|despu[eé]s de|al final de)\s+(?:los\s+)?cr[eé]ditos\b/i,
  /\bpost[- ]credits? scene\b/i,
  /\bmid[- ]credits? scene\b/i,
  /\bafter[- ]credits? scene\b/i,
  /\bduring the credits\b/i
];

export async function detectWikipediaPostCredits(wiki={},{fetchImpl=fetch}={}) {
  const order=[];
  if(wiki?.es)order.push(['es',wiki.es]);
  if(wiki?.en)order.push(['en',wiki.en]);
  for(const [lang,title] of order) {
    try {
      const row=await fetchExtract(title,lang,{introOnly:false,fetchImpl});
      const extract=String(row?.extract||'').slice(0,120000);
      if(!extract)continue;
      const normalized=normalizeText(extract);
      if(POST_CREDITS_PATTERNS.some(pattern=>pattern.test(extract)) || /\bpost credit/.test(normalized) || /\bposcredit/.test(normalized)) {
        return {confirmed:true,sourceName:'Wikipedia',sourceUrl:row.url,lang};
      }
    } catch {}
  }
  return {confirmed:null,sourceName:null,sourceUrl:null};
}
