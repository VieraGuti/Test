import { config } from '../../config.js';
import { normalizeText } from '../../utils.js';
import { fetchWikipediaIntro, detectWikipediaPostCredits } from './wikipedia-provider.js';

const FILM_INSTANCE_IDS=new Set(['Q11424','Q202866','Q24869','Q506240']);
const NON_FILM_WORDS=/\b(?:manga|anime series|serie de anime|television series|serie de television|serie de televisión|videojuego|video game|album|álbum|single|cancion|canción|song|novela|book|libro|personaje|character)\b/i;
const FILM_WORDS=/\b(?:pelicula|película|film|movie|largometraje|animated film|feature film|pelicula de animacion|película de animación)\b/i;

async function fetchJson(url,fetchImpl=fetch){
  const response=await fetchImpl(url,{
    headers:{'user-agent':'ZentralCommunityBot/2.17 (+cinezentralcenter.com)','accept-language':'es-ES,es;q=0.9,en;q=0.7'},
    signal:AbortSignal.timeout(Math.max(1500,Number(config.movieKnowledgeTimeoutMs||9000)))
  });
  if(!response?.ok)throw new Error(`Wikidata HTTP ${response?.status||0}`);
  return response.json();
}

function norm(v=''){return normalizeText(v).replace(/[^a-z0-9ñ ]+/g,' ').replace(/\s+/g,' ').trim();}
function tokens(v=''){return norm(v).split(/\s+/).filter(Boolean);}
function scoreTitle(a='',b=''){
  const aa=norm(a),bb=norm(b);if(!aa||!bb)return 0;if(aa===bb)return 100;if(aa.includes(bb)||bb.includes(aa))return 88;
  const as=new Set(tokens(aa)),bs=new Set(tokens(bb));let common=0;for(const t of as)if(bs.has(t))common++;
  return Math.round((common/Math.max(as.size,bs.size,1))*80);
}
function claimEntityIds(claims=[]){return claims.map(c=>c?.mainsnak?.datavalue?.value?.id).filter(Boolean);}
function claimTime(claim){
  const v=claim?.mainsnak?.datavalue?.value;const raw=v?.time;if(!raw)return null;
  const m=String(raw).match(/^([+-])(\d{4,})-(\d{2})-(\d{2})T/);if(!m)return null;
  const year=Number(m[2]),month=Math.max(1,Number(m[3])||1),day=Math.max(1,Number(m[4])||1);
  return {year,month,day,precision:Number(v?.precision)||9,iso:new Date(Date.UTC(year,month-1,day,12)).toISOString()};
}
function quantityMinutes(claim){
  const v=claim?.mainsnak?.datavalue?.value;if(!v||v.amount==null)return null;
  const amount=Math.abs(Number(v.amount));if(!Number.isFinite(amount))return null;
  const unit=String(v.unit||'');
  if(unit.endsWith('/Q7727')||unit==='1')return amount>=1&&amount<=1000?Math.round(amount):null;
  if(unit.endsWith('/Q11574'))return Math.round(amount/60);
  if(unit.endsWith('/Q25235'))return Math.round(amount*60);
  return amount>=20&&amount<=400?Math.round(amount):null;
}
function descOf(row,entity){return row?.description||entity?.descriptions?.es?.value||entity?.descriptions?.en?.value||'';}
function labelOf(row,entity){return row?.label||entity?.labels?.es?.value||entity?.labels?.en?.value||'';}
function isFilm(row,entity){
  const desc=descOf(row,entity);if(NON_FILM_WORDS.test(desc))return false;
  const ids=claimEntityIds(entity?.claims?.P31||[]);if(ids.some(id=>FILM_INSTANCE_IDS.has(id)))return true;
  return FILM_WORDS.test(desc);
}
function yearHint(title=''){const m=String(title).match(/\b(19\d{2}|20\d{2}|21\d{2})\b/);return m?Number(m[1]):null;}
function cleanQuery(title=''){
  return String(title).replace(/\b(19\d{2}|20\d{2}|21\d{2})\b/g,' ').replace(/\b(?:la|el)?\s*(?:nueva|nuevo|ultima|última|ultimo|último|proxima|próxima|proximo|próximo)\b/gi,' ').replace(/\b(?:pelicula|película|peli|movie|film)\b/gi,' ').replace(/\s+/g,' ').trim()||String(title).trim();
}
async function search(query,lang,fetchImpl){
  const u=new URL('https://www.wikidata.org/w/api.php');u.searchParams.set('action','wbsearchentities');u.searchParams.set('search',query);u.searchParams.set('language',lang);u.searchParams.set('uselang',lang);u.searchParams.set('type','item');u.searchParams.set('limit','10');u.searchParams.set('format','json');u.searchParams.set('origin','*');
  const data=await fetchJson(u,fetchImpl);return Array.isArray(data?.search)?data.search:[];
}
async function entities(ids,fetchImpl){
  if(!ids.length)return{};const u=new URL('https://www.wikidata.org/w/api.php');u.searchParams.set('action','wbgetentities');u.searchParams.set('ids',ids.join('|'));u.searchParams.set('props','claims|labels|descriptions|sitelinks');u.searchParams.set('languages','es|en');u.searchParams.set('format','json');u.searchParams.set('origin','*');
  return (await fetchJson(u,fetchImpl))?.entities||{};
}
async function labels(ids,fetchImpl){
  const unique=[...new Set(ids.filter(Boolean))].slice(0,80);if(!unique.length)return{};
  const data=await entities(unique,fetchImpl);const out={};for(const [id,e] of Object.entries(data))out[id]=e?.labels?.es?.value||e?.labels?.en?.value||id;return out;
}
function rankedCandidates(raw,ents,title){
  const hintYear=yearHint(title);
  return raw.map(row=>{const entity=ents[row.id];if(!entity||!isFilm(row,entity))return null;let score=Math.max(scoreTitle(labelOf(row,entity),title),scoreTitle(labelOf(row,entity),cleanQuery(title)));if(FILM_WORDS.test(descOf(row,entity)))score+=30;const dates=(entity.claims?.P577||[]).map(claimTime).filter(Boolean);if(dates.length)score+=12;if(hintYear&&dates.some(d=>d.year===hintYear))score+=75;return{row,entity,score,dates};}).filter(Boolean).filter(x=>x.score>=55).sort((a,b)=>b.score-a.score);
}
function wikiTitles(entity){return{es:entity?.sitelinks?.eswiki?.title||null,en:entity?.sitelinks?.enwiki?.title||null};}
async function profileFromEntity(row,entity,{fetchImpl=fetch,withPostCredits=false}={}){
  const claims=entity?.claims||{};
  const idGroups={
    directors:claimEntityIds(claims.P57||[]).slice(0,4),cast:claimEntityIds(claims.P161||[]).slice(0,8),genres:claimEntityIds(claims.P136||[]).slice(0,6),countries:claimEntityIds(claims.P495||[]).slice(0,4),follows:claimEntityIds(claims.P155||[]).slice(0,1),followedBy:claimEntityIds(claims.P156||[]).slice(0,1),series:claimEntityIds(claims.P179||[]).slice(0,1)
  };
  const all=[...idGroups.directors,...idGroups.cast,...idGroups.genres,...idGroups.countries,...idGroups.follows,...idGroups.followedBy,...idGroups.series];
  const names=await labels(all,fetchImpl).catch(()=>({}));
  const dates=(claims.P577||[]).map(claimTime).filter(Boolean).sort((a,b)=>b.precision-a.precision||new Date(a.iso)-new Date(b.iso));
  const runtime=(claims.P2047||[]).map(quantityMinutes).find(Number.isFinite)||null;
  const wiki=wikiTitles(entity);
  const intro=await fetchWikipediaIntro(wiki,{fetchImpl}).catch(()=>null);
  const postCredits=withPostCredits?await detectWikipediaPostCredits(wiki,{fetchImpl}).catch(()=>({confirmed:null})):null;
  return {
    provider:'wikidata',providerId:row.id,canonicalTitle:labelOf(row,entity),originalTitle:'',year:dates[0]?.year||null,releaseDate:dates[0]?.iso||null,runtimeMinutes:runtime,
    synopsis:intro?.extract||null,directors:idGroups.directors.map(id=>names[id]).filter(Boolean),cast:idGroups.cast.map(id=>names[id]).filter(Boolean),genres:idGroups.genres.map(id=>names[id]).filter(Boolean),countries:idGroups.countries.map(id=>names[id]).filter(Boolean),certificationES:null,collection:null,
    follows:idGroups.follows[0]?names[idGroups.follows[0]]||null:null,followedBy:idGroups.followedBy[0]?names[idGroups.followedBy[0]]||null:null,series:idGroups.series[0]?names[idGroups.series[0]]||null:null,rating:null,ratingCount:null,wikipedia:wiki,
    postCreditsConfirmed:postCredits?.confirmed??null,postCreditsSourceUrl:postCredits?.sourceUrl||null,sourceName:intro?'Wikipedia / Wikidata':'Wikidata',sourceUrl:intro?.url||`https://www.wikidata.org/wiki/${row.id}`
  };
}

export async function searchWikidataMovie(title,{fetchImpl=fetch}={}){
  if(!title)return{found:false,candidates:[]};
  const query=cleanQuery(title);const jobs=[search(query,'es',fetchImpl).catch(()=>[]),search(query,'en',fetchImpl).catch(()=>[])];const rows=[];
  for(const set of await Promise.all(jobs))for(const row of set)if(!rows.some(x=>x.id===row.id))rows.push(row);
  if(!rows.length)return{found:false,candidates:[]};
  const ents=await entities(rows.slice(0,20).map(r=>r.id),fetchImpl);const ranked=rankedCandidates(rows.slice(0,20),ents,title);if(!ranked.length)return{found:false,candidates:[]};
  const first=ranked[0],second=ranked[1];const ambiguous=Boolean(second&&first.score<second.score+9&&first.row.id!==second.row.id);
  if(ambiguous)return{found:false,ambiguous:true,candidates:ranked.slice(0,5).map(x=>({id:`wikidata:${x.row.id}`,provider:'wikidata',providerId:x.row.id,title:labelOf(x.row,x.entity),year:x.dates[0]?.year||null,description:[x.dates[0]?.year,descOf(x.row,x.entity)].filter(Boolean).join(' · ')}))};
  return{found:true,candidate:{provider:'wikidata',providerId:first.row.id,title:labelOf(first.row,first.entity),row:first.row,entity:first.entity}};
}

export async function fetchWikidataMovieById(id,{fetchImpl=fetch,withPostCredits=false}={}){
  if(!id)return null;const ents=await entities([id],fetchImpl);const entity=ents[id];if(!entity)return null;
  const row={id,label:entity?.labels?.es?.value||entity?.labels?.en?.value||id,description:entity?.descriptions?.es?.value||entity?.descriptions?.en?.value||''};
  if(!isFilm(row,entity))return null;return profileFromEntity(row,entity,{fetchImpl,withPostCredits});
}

export async function lookupWikidataMovie(title,options={}){
  const searchResult=await searchWikidataMovie(title,options);if(!searchResult?.found)return searchResult;
  const profile=await profileFromEntity(searchResult.candidate.row,searchResult.candidate.entity,{...options,withPostCredits:Boolean(options.withPostCredits)});
  return profile?{found:true,profile}:{found:false,candidates:[]};
}
