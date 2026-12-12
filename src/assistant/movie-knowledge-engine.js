import { config } from '../config.js';
import { normalizeText, truncate } from '../utils.js';
import { makePendingChoice } from './choice-resolver.js';
import { extractMovieKnowledgeTitle, knowledgeQuestionLabel } from './movie-question.js';
import { lookupTmdbMovie, fetchTmdbMovieById, tmdbAvailable } from './providers/tmdb-provider.js';
import { lookupWikidataMovie, fetchWikidataMovieById } from './providers/wikidata-movie-provider.js';

const CACHE=new Map();

function cacheKey(title,withPostCredits=false){return `${normalizeText(title)}:${withPostCredits?'post':'base'}`;}
function cacheGet(key){
  const row=CACHE.get(key);if(!row)return null;
  const maxAge=Math.max(5,Number(config.movieKnowledgeCacheMinutes||720))*60_000;
  if(Date.now()-row.at>maxAge){CACHE.delete(key);return null;}
  return row.value;
}
function cacheSet(key,value){
  CACHE.set(key,{at:Date.now(),value});
  if(CACHE.size>300){for(const [k] of [...CACHE.entries()].sort((a,b)=>a[1].at-b[1].at).slice(0,60))CACHE.delete(k);}
  return value;
}

function mergeProfiles(primary,secondary){
  if(!primary)return secondary||null;if(!secondary)return primary;
  const pickArray=(a,b)=>Array.isArray(a)&&a.length?a:(Array.isArray(b)?b:[]);
  return {
    ...secondary,...primary,
    canonicalTitle:primary.canonicalTitle||secondary.canonicalTitle,
    year:primary.year||secondary.year||null,
    releaseDate:primary.releaseDate||secondary.releaseDate||null,
    runtimeMinutes:primary.runtimeMinutes||secondary.runtimeMinutes||null,
    synopsis:primary.synopsis||secondary.synopsis||null,
    directors:pickArray(primary.directors,secondary.directors),
    cast:pickArray(primary.cast,secondary.cast),
    genres:pickArray(primary.genres,secondary.genres),
    countries:pickArray(primary.countries,secondary.countries),
    certificationES:primary.certificationES||secondary.certificationES||null,
    collection:primary.collection||secondary.collection||null,
    follows:primary.follows||secondary.follows||null,
    followedBy:primary.followedBy||secondary.followedBy||null,
    series:primary.series||secondary.series||null,
    rating:primary.rating??secondary.rating??null,
    ratingCount:primary.ratingCount??secondary.ratingCount??null,
    wikipedia:primary.wikipedia||secondary.wikipedia||null,
    postCreditsConfirmed:primary.postCreditsConfirmed??secondary.postCreditsConfirmed??null,
    postCreditsSourceUrl:primary.postCreditsSourceUrl||secondary.postCreditsSourceUrl||null,
    sourceName:[primary.sourceName,secondary.sourceName].filter(Boolean).join(' + '),
    sourceUrl:primary.sourceUrl||secondary.sourceUrl||null
  };
}

function ambiguityText(title,candidates=[]){
  const lines=candidates.slice(0,5).map((row,i)=>`${i+1}. ${row.title}${row.year?` (${row.year})`:''}${row.description?` — ${row.description}`:''}`);
  return `Me salen varias películas que podrían ser *${title}*. ¿Cuál dices?\n\n${lines.join('\n')}`;
}

async function resolveExternalProfile(title,{fetchImpl=fetch,withPostCredits=false}={}){
  const key=cacheKey(title,withPostCredits);const cached=cacheGet(key);if(cached)return cached;
  let tmdb=null;
  if(tmdbAvailable()) {
    try { tmdb=await lookupTmdbMovie(title,{fetchImpl}); } catch { tmdb=null; }
    if(tmdb?.ambiguous)return cacheSet(key,{found:false,ambiguous:true,candidates:tmdb.candidates,provider:'tmdb'});
  }
  let wiki=null;
  const wikiTitle=tmdb?.profile?.canonicalTitle ? `${tmdb.profile.canonicalTitle}${tmdb.profile.year?` ${tmdb.profile.year}`:''}` : title;
  try { wiki=await lookupWikidataMovie(wikiTitle,{fetchImpl,withPostCredits}); } catch { wiki=null; }
  if(!tmdb?.profile && wiki?.ambiguous)return cacheSet(key,{found:false,ambiguous:true,candidates:wiki.candidates,provider:'wikidata'});
  const profile=mergeProfiles(tmdb?.profile||null,wiki?.profile||null);
  if(profile)return cacheSet(key,{found:true,profile});
  return cacheSet(key,{found:false,ambiguous:false,candidates:[]});
}

function parseLocalRuntime(localMovie){
  const m=String(localMovie?.duration||'').match(/(\d{2,3})/);return m?Number(m[1]):null;
}
function localGenres(localMovie){return (localMovie?.genres||[]).filter(Boolean);}
function localTitle(localMovie){return String(localMovie?.title||'').trim();}

function answerLine(kind,{localMovie,profile,title=''}){
  const resolvedTitle=localTitle(localMovie)||profile?.canonicalTitle||String(title||'').trim()||'la película';
  if(kind==='director'){
    const rows=(localMovie?.directors?.length ? localMovie.directors : profile?.directors)||[];
    if(rows.length && localMovie?.directors?.length)return `🎬 En Zentral figura dirigida por *${rows.join(', ')}*.`;
    return rows.length?`🎬 La dirige *${rows.join(', ')}*.`:`🎬 No tengo el director suficientemente confirmado de *${resolvedTitle}*.`;
  }
  if(kind==='cast'){
    const rows=profile?.cast||[];return rows.length?`👥 En el reparto principal están *${rows.slice(0,6).join(', ')}*.`:`👥 No tengo un reparto fiable de *${resolvedTitle}* ahora mismo.`;
  }
  if(kind==='duration'){
    const local=String(localMovie?.duration||'').trim();const mins=parseLocalRuntime(localMovie)||profile?.runtimeMinutes||null;
    if(local)return `⏱️ En Zentral figura con una duración de *${local}*.`;
    return mins?`⏱️ La duración publicada es de *${mins} min*.`:`⏱️ No tengo una duración suficientemente fiable de *${resolvedTitle}*.`;
  }
  if(kind==='synopsis'){
    const synopsis=String(localMovie?.synopsis||profile?.synopsis||'').trim();
    return synopsis?`📝 ${truncate(synopsis,900)}`:`📝 No tengo una sinopsis verificada de *${resolvedTitle}* ahora mismo.`;
  }
  if(kind==='age'){
    if(localMovie?.ageRating)return `🔞 En Zentral figura como *${localMovie.ageRating}*.`;
    if(profile?.certificationES)return `🔞 La clasificación española que encuentro es *${profile.certificationES}*.`;
    return `🔞 No tengo una clasificación española suficientemente fiable de *${resolvedTitle}*.`;
  }
  if(kind==='kids'){
    if(localMovie?.ageRating)return `👧 Para edad, la referencia que tenemos en Zentral es *${localMovie.ageRating}*. Prefiero usar esa clasificación antes que decirte subjetivamente si “es para niños”.`;
    if(profile?.certificationES)return `👧 La clasificación española que encuentro es *${profile.certificationES}*. Esa es una referencia más fiable que una recomendación subjetiva por edad.`;
    const genres=[...localGenres(localMovie),...(profile?.genres||[])].map(x=>normalizeText(x));
    if(genres.some(x=>/family|familiar|animacion|animación/.test(x)))return `👧 Aparece como ${[...new Set([...(localGenres(localMovie)||[]),...(profile?.genres||[])])].slice(0,3).join(', ')}, pero no tengo una clasificación española verificada para decirte una edad concreta.`;
    return `👧 No tengo una clasificación por edad suficientemente fiable de *${resolvedTitle}* para recomendarla a un niño sin inventar.`;
  }
  if(kind==='postcredits'){
    if(profile?.postCreditsConfirmed===true)return '🎞️ Sí: encuentro una referencia pública que confirma contenido durante o después de los créditos. No te cuento qué pasa.';
    return '🎞️ No encuentro una confirmación suficientemente fiable sobre postcréditos. Prefiero no decirte que sí o que no sin una fuente clara.';
  }
  if(kind==='is_sequel'){
    if(profile?.follows)return `🔗 Sí. Continúa a *${profile.follows}*.`;
    if(profile?.series||profile?.collection)return `🔗 Forma parte de *${profile.series||profile.collection}*, pero no tengo confirmado un predecesor directo.`;
    return `🔗 No tengo suficiente información estructurada para confirmar si *${resolvedTitle}* es una secuela directa.`;
  }
  if(kind==='has_sequel'){
    if(profile?.followedBy)return `🔗 Sí. La continuación registrada es *${profile.followedBy}*.`;
    return `🔗 No tengo una continuación confirmada para *${resolvedTitle}* en las fuentes que estoy usando.`;
  }
  if(kind==='saga'){
    const saga=profile?.series||profile?.collection;
    return saga?`🎬 Forma parte de *${saga}*.`:`🎬 No tengo una saga/franquicia confirmada para *${resolvedTitle}*.`;
  }
  if(kind==='genre'){
    const rows=[...new Set([...(localGenres(localMovie)||[]),...(profile?.genres||[])])].filter(Boolean);
    return rows.length?`🎭 Género: *${rows.slice(0,5).join(', ')}*.`:`🎭 No tengo el género suficientemente confirmado de *${resolvedTitle}*.`;
  }
  if(kind==='country'){
    const rows=profile?.countries||[];return rows.length?`🌍 País${rows.length>1?'es':''}: *${rows.slice(0,4).join(', ')}*.`:`🌍 No tengo el país de origen suficientemente confirmado de *${resolvedTitle}*.`;
  }
  if(kind==='year'){
    return profile?.year?`📅 Es de *${profile.year}*.`:`📅 No tengo el año suficientemente confirmado de *${resolvedTitle}*.`;
  }
  if(kind==='rating'){
    if(profile?.rating!=null && profile?.ratingCount!=null)return `⭐ En TMDB figura con *${profile.rating.toFixed(1)}/10* (${profile.ratingCount.toLocaleString('es-ES')} votos).`;
    return `⭐ No tengo una valoración pública consistente de *${resolvedTitle}* para darte una cifra fiable.`;
  }
  return null;
}

function canAnswerLocally(kind,localMovie){
  if(!localMovie)return false;
  if(kind==='duration')return Boolean(localMovie.duration);
  if(kind==='synopsis')return Boolean(String(localMovie.synopsis||'').trim());
  if(kind==='age'||kind==='kids')return Boolean(localMovie.ageRating);
  if(kind==='genre')return Boolean((localMovie.genres||[]).length);
  if(kind==='director')return Boolean((localMovie.directors||[]).length);
  return false;
}

function needsPostCredits(kinds=[]){return kinds.includes('postcredits');}

export function composeMovieKnowledgeAnswer({kinds=[],localMovie=null,profile=null,title=''}){
  const resolvedTitle=localTitle(localMovie)||profile?.canonicalTitle||title||'Película';
  const lines=[];
  for(const kind of kinds){const line=answerLine(kind,{localMovie,profile,title:resolvedTitle});if(line)lines.push(line);}
  if(!lines.length)return `No tengo suficiente información verificada sobre *${resolvedTitle}* para responder eso.`;
  if(lines.length===1)return lines[0];
  return `*${resolvedTitle}*\n\n${lines.join('\n')}`;
}

export async function resolveMovieKnowledge(rawText,{kinds=[],localMovie=null,context={},fetchImpl=fetch}={}){
  const fallback=localTitle(localMovie)||context?.knowledgeMovie?.title||context?.releaseQueryTitle||'';
  const title=extractMovieKnowledgeTitle(rawText,{fallback});
  if(!title)return {kind:'needs_title',text:'¿De qué película hablas?',contextPatch:{lastTopic:'movie_knowledge'}};
  const uniqueKinds=[...new Set(kinds)].filter(Boolean);
  if(!uniqueKinds.length)return {kind:'unsupported',text:`¿Qué quieres saber de *${title}*?`,contextPatch:{lastTopic:'movie_knowledge',knowledgeMovie:{title}}};

  const allLocal=uniqueKinds.every(kind=>canAnswerLocally(kind,localMovie));
  if(allLocal){
    return {kind:'answer',text:composeMovieKnowledgeAnswer({kinds:uniqueKinds,localMovie,title}),contextPatch:{pendingChoice:null,lastTopic:'movie_knowledge',releaseQueryTitle:title,knowledgeMovie:{title,localMovieKey:localMovie?.key||null,provider:'zentral'}}};
  }

  if(!config.movieKnowledgeEnabled){
    return {kind:'disabled',text:composeMovieKnowledgeAnswer({kinds:uniqueKinds,localMovie,title}),contextPatch:{lastTopic:'movie_knowledge',releaseQueryTitle:title,knowledgeMovie:{title,localMovieKey:localMovie?.key||null}}};
  }

  const external=await resolveExternalProfile(title,{fetchImpl,withPostCredits:needsPostCredits(uniqueKinds)});
  if(external?.ambiguous){
    const candidates=external.candidates||[];
    return {
      kind:'ambiguous',text:ambiguityText(title,candidates),candidates,
      contextPatch:{
        lastTopic:'movie_knowledge',releaseQueryTitle:title,
        pendingChoice:makePendingChoice('movie_knowledge',title,candidates,{meta:{questionKinds:uniqueKinds,localMovieKey:localMovie?.key||null,originalText:String(rawText||'')}})
      }
    };
  }
  const profile=external?.profile||null;
  const canonical=profile?.canonicalTitle||title;
  return {
    kind:'answer',
    text:composeMovieKnowledgeAnswer({kinds:uniqueKinds,localMovie,profile,title:canonical}),
    profile,
    contextPatch:{pendingChoice:null,lastTopic:'movie_knowledge',releaseQueryTitle:canonical,knowledgeMovie:{title:canonical,year:profile?.year||null,provider:profile?.provider||null,providerId:profile?.providerId||null,localMovieKey:localMovie?.key||null}}
  };
}

async function profileFromChoice(option,{fetchImpl=fetch,withPostCredits=false}={}){
  const provider=option?.provider||String(option?.id||'').split(':')[0];
  const providerId=option?.providerId||String(option?.id||'').split(':').slice(1).join(':');
  if(provider==='tmdb'){
    const tmdb=await fetchTmdbMovieById(providerId,{fetchImpl});
    if(!tmdb)return null;
    let wiki=null;
    try{const result=await lookupWikidataMovie(`${tmdb.canonicalTitle}${tmdb.year?` ${tmdb.year}`:''}`,{fetchImpl,withPostCredits});wiki=result?.profile||null;}catch{}
    return mergeProfiles(tmdb,wiki);
  }
  if(provider==='wikidata')return fetchWikidataMovieById(providerId,{fetchImpl,withPostCredits});
  return null;
}

export async function resolveSelectedMovieKnowledgeCandidate(option,pending,{fetchImpl=fetch,localMovie=null}={}){
  const kinds=pending?.meta?.questionKinds||[];
  const profile=await profileFromChoice(option,{fetchImpl,withPostCredits:needsPostCredits(kinds)}).catch(()=>null);
  const title=profile?.canonicalTitle||option?.title||pending?.query||'la película';
  return {
    kind:'answer',
    text:composeMovieKnowledgeAnswer({kinds,localMovie,profile,title}),
    contextPatch:{pendingChoice:null,lastTopic:'movie_knowledge',releaseQueryTitle:title,knowledgeMovie:{title,year:profile?.year||option?.year||null,provider:profile?.provider||option?.provider||null,providerId:profile?.providerId||option?.providerId||null,localMovieKey:localMovie?.key||null}}
  };
}
