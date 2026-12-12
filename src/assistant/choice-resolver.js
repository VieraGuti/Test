import { normalizeText } from '../utils.js';
import { ordinalChoice } from '../whatsapp-intelligence.js';

const DEFAULT_TTL_MS = 30 * 60 * 1000;

function tokens(value='') {
  return normalizeText(value)
    .replace(/[^a-z0-9ñ ]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

function similarity(a='', b='') {
  const aa=tokens(a), bb=tokens(b);
  if(!aa.length || !bb.length) return 0;
  const as=new Set(aa), bs=new Set(bb);
  let common=0;
  for(const token of as) if(bs.has(token)) common++;
  const union=new Set([...as,...bs]).size || 1;
  return common/union;
}

export function makePendingChoice(kind, query, options=[], { ttlMs=DEFAULT_TTL_MS, meta={} }={}) {
  const now=Date.now();
  return {
    version:1,
    kind:String(kind||'choice'),
    query:String(query||''),
    createdAt:new Date(now).toISOString(),
    expiresAt:new Date(now+ttlMs).toISOString(),
    options:(options||[]).slice(0,10).map((option,index)=>({
      index,
      id:String(option?.id ?? index),
      title:String(option?.title || option?.label || `Opción ${index+1}`),
      description:String(option?.description || ''),
      ...option
    })),
    meta:meta && typeof meta==='object' ? meta : {}
  };
}

export function pendingChoiceActive(pending, now=Date.now()) {
  if(!pending || !Array.isArray(pending.options) || !pending.options.length) return false;
  const expires=new Date(pending.expiresAt || 0).getTime();
  return Number.isFinite(expires) && expires>now;
}

export function resolvePendingChoice(rawText, pending, { now=Date.now() }={}) {
  if(!pendingChoiceActive(pending,now)) return { matched:false, expired:Boolean(pending), option:null, index:null };
  const raw=String(rawText||'').trim();
  const t=normalizeText(raw).replace(/[^a-z0-9ñ ]+/g,' ').replace(/\s+/g,' ').trim();
  if(!t) return { matched:false, expired:false, option:null, index:null };

  let index=ordinalChoice(t);
  if(index!=null && pending.options[index]) {
    return { matched:true, expired:false, option:pending.options[index], index, method:'ordinal' };
  }

  // “esa”, “esa misma”, “la de arriba” only resolves automatically when there is one option.
  if(/^(?:esa|ese|esa misma|ese mismo|la misma|el mismo|la de arriba|la unica|la única)$/.test(t) && pending.options.length===1) {
    return { matched:true, expired:false, option:pending.options[0], index:0, method:'deictic-single' };
  }

  // Years are common disambiguators for films: “la de 2026”.
  const year=t.match(/\b(19\d{2}|20\d{2}|21\d{2})\b/)?.[1] || null;
  if(year) {
    const matches=pending.options.filter(option=>{
      const haystack=`${option.title||''} ${option.description||''} ${option.year||''} ${option.date||''}`;
      return String(haystack).includes(year);
    });
    if(matches.length===1) {
      const idx=pending.options.indexOf(matches[0]);
      return { matched:true, expired:false, option:matches[0], index:idx, method:'year' };
    }
  }

  // Allow a user to answer with part of the shown title instead of a number.
  const scored=pending.options.map((option,i)=>({
    option,
    index:i,
    score:Math.max(
      similarity(t, option.title),
      similarity(t, `${option.title} ${option.description||''}`)
    )
  })).sort((a,b)=>b.score-a.score);
  if(scored[0]?.score>=0.46 && (!scored[1] || scored[0].score-scored[1].score>=0.12)) {
    return { matched:true, expired:false, option:scored[0].option, index:scored[0].index, method:'title' };
  }

  return { matched:false, expired:false, option:null, index:null };
}

export function looksLikeChoiceReply(rawText='') {
  const t=normalizeText(rawText).replace(/[^a-z0-9ñ ]+/g,' ').replace(/\s+/g,' ').trim();
  return /^(?:[1-9]|opcion [1-9]|opción [1-9]|numero [1-9]|número [1-9]|la primera|la segunda|la tercera|la cuarta|la quinta|primera|segunda|tercera|cuarta|quinta|esa|ese|esa misma|ese mismo|la misma|el mismo|la de arriba|la de abajo|la de 19\d{2}|la de 20\d{2}|19\d{2}|20\d{2})$/.test(t);
}
