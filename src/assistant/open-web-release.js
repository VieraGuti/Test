import { config } from '../config.js';
import { normalizeText } from '../utils.js';

const MONTHS=new Map([
  ['enero',1],['febrero',2],['marzo',3],['abril',4],['mayo',5],['junio',6],
  ['julio',7],['agosto',8],['septiembre',9],['setiembre',9],['octubre',10],['noviembre',11],['diciembre',12]
]);

function decodeHtml(value='') {
  return String(value)
    .replace(/&amp;/gi,'&').replace(/&quot;/gi,'"').replace(/&#39;/gi,"'")
    .replace(/&lt;/gi,'<').replace(/&gt;/gi,'>')
    .replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n)||32));
}

function stripHtml(value='') {
  return decodeHtml(String(value).replace(/<script[\s\S]*?<\/script>/gi,' ').replace(/<style[\s\S]*?<\/style>/gi,' ').replace(/<[^>]+>/g,' ')).replace(/\s+/g,' ').trim();
}

function titleTokens(value='') {
  return normalizeText(value).replace(/[^a-z0-9ñ ]+/g,' ').split(/\s+/).filter(x=>x.length>=3 && !['pelicula','película','nueva','nuevo','para','cuando','sale','estreno'].includes(x));
}

function datePartsFromText(value='') {
  const t=normalizeText(value).replace(/\s+/g,' ');
  let m=t.match(/\b(\d{1,2})\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)(?:\s+de)?\s+(20\d{2})\b/);
  if(m) return {year:Number(m[3]),month:MONTHS.get(m[2]),day:Number(m[1]),precision:11};
  m=t.match(/\b(\d{1,2})[\/.\-](\d{1,2})[\/.\-](20\d{2})\b/);
  if(m) return {year:Number(m[3]),month:Number(m[2]),day:Number(m[1]),precision:11};
  m=t.match(/\b(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\s+(?:de\s+)?(20\d{2})\b/);
  if(m) return {year:Number(m[2]),month:MONTHS.get(m[1]),day:1,precision:10};
  return null;
}

function iso(parts) {
  if(!parts) return null;
  const d=new Date(Date.UTC(parts.year,parts.month-1,parts.day||1,12));
  if(d.getUTCFullYear()!==parts.year || d.getUTCMonth()+1!==parts.month || d.getUTCDate()!==(parts.day||1)) return null;
  return d.toISOString();
}

function unwrapDuckUrl(href='') {
  try {
    const url=new URL(decodeHtml(href),'https://html.duckduckgo.com');
    const uddg=url.searchParams.get('uddg');
    return uddg ? decodeURIComponent(uddg) : url.toString();
  } catch { return ''; }
}

export function parseDuckDuckGoResults(html='') {
  const rows=[];
  const blockRe=/<div[^>]+class=["'][^"']*result[^"']*["'][^>]*>([\s\S]*?)(?=<div[^>]+class=["'][^"']*result|$)/gi;
  let block;
  while((block=blockRe.exec(String(html)))) {
    const value=block[1];
    const a=value.match(/<a[^>]+class=["'][^"']*result__a[^"']*["'][^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
    if(!a) continue;
    const snippet=value.match(/<(?:a|div)[^>]+class=["'][^"']*result__snippet[^"']*["'][^>]*>([\s\S]*?)<\/(?:a|div)>/i)?.[1] || '';
    const url=unwrapDuckUrl(a[1]);
    if(!url) continue;
    rows.push({url,title:stripHtml(a[2]),snippet:stripHtml(snippet)});
  }
  return rows.slice(0,10);
}

function domainQuality(url='') {
  let host='';
  try{host=new URL(url).hostname.replace(/^www\./,'');}catch{return 0;}
  if(/(?:doraemon-world\.com|luk\.es|disney\.es|warnerbros\.es|universalpictures\.es|sonypictures\.es|paramountpictures\.es)$/.test(host)) return 45;
  if(/(?:youtube\.com|youtu\.be)$/.test(host)) return 28;
  if(/(?:sensacine\.com|filmaffinity\.com|imdb\.com|ecartelera\.com|fotogramas\.es|crunchyroll\.com)$/.test(host)) return 22;
  if(/(?:wikipedia\.org|wikidata\.org)$/.test(host)) return 12;
  return 5;
}

function resultScore(row,title,now=Date.now()) {
  const hay=normalizeText(`${row.title} ${row.snippet}`);
  const tokens=titleTokens(title);
  const ratio=tokens.length ? tokens.filter(t=>hay.includes(t)).length/tokens.length : 0;
  if(ratio<0.6) return {score:-1};
  if(!/\b(?:pelicula|película|film|cine|cines|estreno|estrena|the movie)\b/.test(hay)) return {score:-1};
  const parts=datePartsFromText(hay);
  if(!parts) return {score:-1};
  const date=iso(parts);
  if(!date) return {score:-1};
  let score=Math.round(ratio*55)+domainQuality(row.url);
  const spainSpecific=/\b(?:espana|españa|cines de espana|cines españoles|en cines el|en cines desde)\b/.test(hay);
  if(spainSpecific) score+=35;
  if(/\b(?:estreno|estrena|en cines|llega a los cines)\b/.test(hay)) score+=25;
  const future=new Date(date).getTime()>=now-86400000;
  if(future) score+=10;
  return {score,date,precision:parts.precision,spainSpecific,future};
}

export async function lookupOpenWebRelease(title,{fetchImpl=fetch,now=Date.now()}={}) {
  if(!config.whatsappReleaseInternetLookup || !title) return {found:false,checked:false,source:'open-web'};
  try {
    const year=new Date(now).getUTCFullYear();
    const query=`${title} película estreno España ${year} ${year+1}`;
    const url=`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
    const response=await fetchImpl(url,{headers:{'user-agent':'Mozilla/5.0 ZentralCinemaAssistant/2.16','accept-language':'es-ES,es;q=0.9'},signal:AbortSignal.timeout(Math.max(1500,Number(config.whatsappReleaseLookupTimeoutMs||9000)))});
    if(!response?.ok) throw new Error(`HTTP ${response?.status||0}`);
    const html=await response.text();
    const ranked=parseDuckDuckGoResults(html)
      .map(row=>({...row,...resultScore(row,title,now)}))
      .filter(row=>row.score>=80 && row.date)
      .sort((a,b)=>b.score-a.score);
    if(!ranked.length) return {found:false,checked:true,source:'open-web'};

    const best=ranked[0];
    const conflicts=ranked.filter(row=>row.date!==best.date && row.score>=best.score-8);
    if(conflicts.length) {
      return {found:false,ambiguous:true,checked:true,source:'open-web',candidates:[best,...conflicts].slice(0,4).map(row=>({title:row.title,description:new URL(row.url).hostname,date:row.date,precision:row.precision,spainSpecific:row.spainSpecific,future:row.future,sourceUrl:row.url,sourceName:new URL(row.url).hostname}))};
    }
    return {found:true,ambiguous:false,title:String(title||'').trim(),sourceHeadline:best.title||'',date:best.date,precision:best.precision,spainSpecific:best.spainSpecific,future:best.future,source:'open-web',sourceName:new URL(best.url).hostname,sourceUrl:best.url,checked:true};
  } catch(error) {
    return {found:false,checked:false,source:'open-web',error:String(error?.message||error)};
  }
}
