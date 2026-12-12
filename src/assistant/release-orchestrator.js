import { lookupOfficialCinemaWebsite, resolveMovieRelease, formatReleaseDate } from '../movie-release.js';
import { makePendingChoice } from './choice-resolver.js';
import { releaseAmbiguityText, releaseExternalDateText, releaseCinemaDateText, releaseNoDateText } from './response-style.js';

export async function resolveReleaseConversation(title, { now=Date.now() }={}) {
  const resolved=await resolveMovieRelease(title,{now});
  const official=resolved?.official;
  const internet=resolved?.internet;

  if(official?.date) {
    return {
      kind:'cinema_date',
      text:releaseCinemaDateText({title,dateLabel:formatReleaseDate(official.date,official.precision)}),
      contextPatch:{pendingChoice:null,releaseQueryTitle:title,lastTopic:'premieres'}
    };
  }

  if(internet?.ambiguous) {
    const candidates=(internet.candidates||[]).slice(0,5);
    return {
      kind:'ambiguous',
      text:releaseAmbiguityText(title,candidates),
      candidates,
      contextPatch:{
        releaseQueryTitle:title,
        lastTopic:'premieres',
        pendingChoice:makePendingChoice('release_movie',title,candidates,{meta:{source:'wikidata'}})
      }
    };
  }

  if(internet?.date) {
    const canonicalTitle=internet.title || title;
    return {
      kind:'external_date',
      text:releaseExternalDateText({
        title:canonicalTitle,
        dateLabel:formatReleaseDate(internet.date,internet.precision),
        spainSpecific:Boolean(internet.spainSpecific),
        past:internet.future===false,
        localFound:Boolean(official?.found)
      }),
      contextPatch:{pendingChoice:null,releaseQueryTitle:canonicalTitle,lastTopic:'premieres'}
    };
  }

  const canonicalTitle=internet?.title || title;
  return {
    kind:'no_date',
    text:releaseNoDateText({
      title:canonicalTitle,
      officialFound:Boolean(official?.found),
      externalChecked:internet?.checked!==false
    }),
    contextPatch:{pendingChoice:null,releaseQueryTitle:canonicalTitle,lastTopic:'premieres'}
  };
}

export async function resolveSelectedReleaseCandidate(option) {
  const title=option?.title || '';
  if(!title) return {kind:'invalid',text:'No he podido identificar esa opción. Dime el título de la película y lo reviso.',contextPatch:{pendingChoice:null}};
  const official=await lookupOfficialCinemaWebsite(title).catch(()=>null);
  if(official?.date) {
    return {
      kind:'cinema_date',
      text:releaseCinemaDateText({title,dateLabel:formatReleaseDate(official.date,official.precision)}),
      contextPatch:{pendingChoice:null,releaseQueryTitle:title,lastTopic:'premieres'}
    };
  }
  if(option.date) {
    return {
      kind:'external_date',
      text:releaseExternalDateText({
        title,
        dateLabel:formatReleaseDate(option.date,option.precision),
        spainSpecific:Boolean(option.spainSpecific),
        past:option.future===false,
        localFound:Boolean(official?.found)
      }),
      contextPatch:{pendingChoice:null,releaseQueryTitle:title,lastTopic:'premieres'}
    };
  }
  return {
    kind:'no_date',
    text:releaseNoDateText({title,officialFound:Boolean(official?.found),externalChecked:true}),
    contextPatch:{pendingChoice:null,releaseQueryTitle:title,lastTopic:'premieres'}
  };
}
