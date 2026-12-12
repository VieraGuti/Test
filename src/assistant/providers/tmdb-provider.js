import { config } from '../../config.js';
import { normalizeText } from '../../utils.js';

function authHeaders() {
  const headers={
    accept:'application/json',
    'accept-language':'es-ES,es;q=0.9,en;q=0.7',
    'user-agent':'ZentralCommunityBot/2.17 (+cinezentralcenter.com)'
  };
  if(config.tmdbReadToken) headers.authorization=`Bearer ${config.tmdbReadToken}`;
  return headers;
}

function hasCredentials() {
  return Boolean(config.tmdbReadToken || config.tmdbApiKey);
}

function withKey(url) {
  const u=new URL(url);
  if(!config.tmdbReadToken && config.tmdbApiKey) u.searchParams.set('api_key',config.tmdbApiKey);
  return u;
}

async function fetchJson(url, fetchImpl=fetch) {
  const response=await fetchImpl(withKey(url),{
    headers:authHeaders(),
    signal:AbortSignal.timeout(Math.max(1500,Number(config.movieKnowledgeTimeoutMs||9000)))
  });
  if(!response?.ok) throw new Error(`TMDB HTTP ${response?.status||0}`);
  return response.json();
}

function norm(value='') {
  return normalizeText(value).replace(/[^a-z0-9ñ ]+/g,' ').replace(/\s+/g,' ').trim();
}

function tokens(value='') {
  return norm(value).split(/\s+/).filter(Boolean);
}

function titleScore(a='',b='') {
  const aa=norm(a),bb=norm(b);
  if(!aa||!bb)return 0;
  if(aa===bb)return 100;
  if(aa.includes(bb)||bb.includes(aa))return 88;
  const as=new Set(tokens(aa)),bs=new Set(tokens(bb));
  let common=0;
  for(const token of as)if(bs.has(token))common++;
  return Math.round((common/Math.max(as.size,bs.size,1))*80);
}

function yearHint(title='') {
  const m=String(title).match(/\b(19\d{2}|20\d{2}|21\d{2})\b/);
  return m?Number(m[1]):null;
}

function cleanQuery(title='') {
  return String(title)
    .replace(/\b(19\d{2}|20\d{2}|21\d{2})\b/g,' ')
    .replace(/\b(?:la|el)?\s*(?:nueva|nuevo|ultima|última|ultimo|último|proxima|próxima|proximo|próximo)\b/gi,' ')
    .replace(/\b(?:pelicula|película|peli|movie|film)\b/gi,' ')
    .replace(/\s+/g,' ')
    .trim() || String(title).trim();
}

function candidateScore(row,query) {
  let score=Math.max(titleScore(row?.title||'',query),titleScore(row?.original_title||'',query));
  const year=yearHint(query);
  if(year && String(row?.release_date||'').startsWith(String(year)))score+=70;
  if(row?.popularity)score+=Math.min(10,Math.log10(Math.max(1,row.popularity))*3);
  return score;
}

function certificationES(details) {
  const rows=details?.release_dates?.results || [];
  const es=rows.find(row=>row.iso_3166_1==='ES');
  if(!es)return null;
  const releases=(es.release_dates||[]).filter(row=>String(row.certification||'').trim());
  if(!releases.length)return null;
  const priority=new Map([[3,4],[2,3],[4,2],[1,1]]);
  releases.sort((a,b)=>(priority.get(b.type)||0)-(priority.get(a.type)||0));
  return releases[0].certification || null;
}

function profileFromDetails(details) {
  const crew=details?.credits?.crew || [];
  const cast=details?.credits?.cast || [];
  const directors=[...new Set(crew.filter(row=>row.job==='Director').map(row=>row.name).filter(Boolean))].slice(0,4);
  const actors=cast.map(row=>row.name).filter(Boolean).slice(0,8);
  const countries=(details?.production_countries||[]).map(row=>row.name).filter(Boolean);
  const genres=(details?.genres||[]).map(row=>row.name).filter(Boolean);
  const collection=details?.belongs_to_collection?.name || null;
  return {
    provider:'tmdb',
    providerId:String(details?.id||''),
    canonicalTitle:details?.title || details?.original_title || '',
    originalTitle:details?.original_title || '',
    year:details?.release_date ? Number(String(details.release_date).slice(0,4)) || null : null,
    releaseDate:details?.release_date || null,
    runtimeMinutes:Number(details?.runtime)||null,
    synopsis:String(details?.overview||'').trim() || null,
    directors,
    cast:actors,
    genres,
    countries,
    certificationES:certificationES(details),
    collection,
    follows:null,
    followedBy:null,
    series:collection,
    rating:Number.isFinite(Number(details?.vote_average)) ? Number(details.vote_average) : null,
    ratingCount:Number.isFinite(Number(details?.vote_count)) ? Number(details.vote_count) : null,
    wikipedia:null,
    sourceName:'TMDB',
    sourceUrl:details?.id ? `https://www.themoviedb.org/movie/${details.id}` : null
  };
}

export function tmdbAvailable() {
  return hasCredentials();
}

export async function searchTmdbMovie(title,{fetchImpl=fetch}={}) {
  if(!hasCredentials()||!title)return {available:false,found:false,candidates:[]};
  const u=new URL('https://api.themoviedb.org/3/search/movie');
  u.searchParams.set('query',cleanQuery(title));
  u.searchParams.set('language','es-ES');
  u.searchParams.set('include_adult','false');
  const data=await fetchJson(u,fetchImpl);
  const ranked=(data?.results||[])
    .map(row=>({...row,_score:candidateScore(row,title)}))
    .filter(row=>row._score>=50)
    .sort((a,b)=>b._score-a._score || (b.popularity||0)-(a.popularity||0));
  if(!ranked.length)return {available:true,found:false,candidates:[]};
  const first=ranked[0],second=ranked[1];
  const ambiguous=Boolean(second && first._score<second._score+8 && first.id!==second.id);
  if(ambiguous) {
    return {
      available:true,found:false,ambiguous:true,
      candidates:ranked.slice(0,5).map(row=>({
        id:`tmdb:${row.id}`,
        provider:'tmdb',
        providerId:String(row.id),
        title:row.title||row.original_title||title,
        year:row.release_date?Number(row.release_date.slice(0,4))||null:null,
        description:[row.release_date?.slice(0,4),row.original_title&&row.original_title!==row.title?row.original_title:null].filter(Boolean).join(' · ')
      }))
    };
  }
  return {available:true,found:true,candidate:{provider:'tmdb',providerId:String(first.id),title:first.title||title,year:first.release_date?Number(first.release_date.slice(0,4))||null:null}};
}

export async function fetchTmdbMovieById(id,{fetchImpl=fetch}={}) {
  if(!hasCredentials()||!id)return null;
  const u=new URL(`https://api.themoviedb.org/3/movie/${encodeURIComponent(id)}`);
  u.searchParams.set('language','es-ES');
  u.searchParams.set('append_to_response','credits,release_dates');
  const details=await fetchJson(u,fetchImpl);
  return profileFromDetails(details);
}

export async function lookupTmdbMovie(title,options={}) {
  const search=await searchTmdbMovie(title,options);
  if(!search?.found)return search;
  const profile=await fetchTmdbMovieById(search.candidate.providerId,options);
  return profile?{available:true,found:true,profile}:{available:true,found:false,candidates:[]};
}
