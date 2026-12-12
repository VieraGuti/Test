import { config } from './config.js';
import { slugify, unique } from './utils.js';

function decodeHtml(input='') {
  return String(input)
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_,n)=>String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_,n)=>String.fromCodePoint(parseInt(n,16)));
}

function stripTags(value='') {
  return decodeHtml(String(value).replace(/<[^>]*>/g,' ')).replace(/\s+/g,' ').trim();
}

function absoluteUrl(raw, base=config.website) {
  try { return new URL(decodeHtml(String(raw || '')), base).toString(); }
  catch { return raw || null; }
}

function canaryTodayKey(value=Date.now()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone:'Atlantic/Canary', year:'numeric', month:'2-digit', day:'2-digit'
  }).format(new Date(value));
}

function canaryWallClockToIso(dateKey, hhmm) {
  const [y,m,d] = String(dateKey || '').split('-').map(Number);
  const [hh,mm] = String(hhmm || '').split(':').map(Number);
  if (![y,m,d,hh,mm].every(Number.isFinite)) return null;
  const naive = Date.UTC(y,m-1,d,hh,mm,0);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone:'Atlantic/Canary', year:'numeric', month:'2-digit', day:'2-digit',
    hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23'
  }).formatToParts(new Date(naive));
  const p = Object.fromEntries(parts.map(x=>[x.type,x.value]));
  const viewedAsUtc = Date.UTC(Number(p.year),Number(p.month)-1,Number(p.day),Number(p.hour),Number(p.minute),Number(p.second));
  const offset = viewedAsUtc - naive;
  return new Date(naive - offset).toISOString();
}

function canaryTime(iso) {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone:'Atlantic/Canary', hour:'2-digit', minute:'2-digit', hourCycle:'h23'
    }).format(new Date(iso));
  } catch { return ''; }
}

function canaryDateKey(iso) {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone:'Atlantic/Canary', year:'numeric', month:'2-digit', day:'2-digit'
    }).format(new Date(iso));
  } catch { return ''; }
}

function normalizeTitle(value='') {
  return String(value || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g,'')
    .toLowerCase().replace(/&amp;/g,'&')
    .replace(/[^a-z0-9]+/g,' ').replace(/\s+/g,' ').trim();
}

export function normalizeWidgetAgeRating(meta='') {
  const text=stripTags(meta);
  if (/todos\s+los\s+p[uú]blicos/i.test(text)) return 'Todos los públicos';
  if (/pendiente/i.test(text)) return null;
  const age=text.match(/no\s+recomendada?\s+para\s+menores\s+de\s+(\d{1,2})\s*a[nñ]os/i)?.[1]
    || text.match(/\+(\d{1,2})\b/)?.[1];
  return age ? `+${age}` : null;
}

function parseMeta(meta='') {
  const text=stripTags(meta);
  const duration=text.match(/\b(\d{2,3})\s*min\b/i)?.[1] || null;
  const directorText=text.match(/(?:^|·)\s*Dir\.\s*([^·]+)$/i)?.[1]?.trim() || '';
  const directors=directorText ? directorText.split(/\s*,\s*/).map(x=>x.trim()).filter(Boolean) : [];
  return {
    duration:duration ? `${duration} min` : null,
    ageRating:normalizeWidgetAgeRating(text),
    directors
  };
}

function firstClassBlock(segment, className) {
  const re=new RegExp(`<[^>]+class=["'][^"']*\\b${className}\\b[^"']*["'][^>]*>([\\s\\S]*?)<\\/[^>]+>`, 'i');
  return segment.match(re)?.[1] || '';
}

/**
 * Parsea el nuevo bloque .billboard/.movie-card de cinezentralcenter.com.
 * No depende de un framework ni de Kinetike y se puede probar con HTML guardado.
 */
export function parseZentralBillboardHtml(rawHtml,{dateKey=canaryTodayKey(),baseUrl=config.website}={}) {
  const html=decodeHtml(rawHtml);
  const parts=html.split(/<div\s+class=["'][^"']*\bmovie-card\b[^"']*["'][^>]*>/i).slice(1);
  const movies=[];
  const sessions=[];

  for(const part of parts) {
    const title=stripTags(firstClassBlock(part,'movie-title'));
    if(!title) continue;
    const genre=stripTags(firstClassBlock(part,'genre-badge'));
    const metaText=stripTags(firstClassBlock(part,'movie-meta'));
    const versionText=stripTags(firstClassBlock(part,'movie-idiomas')) || null;
    const futureLabel=stripTags(firstClassBlock(part,'sessions-label-futuro')) || null;
    const posterRaw=part.match(/<img[^>]+src=["']([^"']+)["'][^>]*>/i)?.[1] || null;
    const posterUrl=posterRaw ? absoluteUrl(posterRaw,baseUrl) : null;
    const meta=parseMeta(metaText);
    const titleKey=normalizeTitle(title);
    const movie={
      id:`widget-${slugify(title)}`,
      title,
      titleKey,
      posterUrl,
      genres:genre ? [genre] : [],
      duration:meta.duration,
      ageRating:meta.ageRating,
      directors:meta.directors,
      versionText,
      futureLabel
    };
    movies.push(movie);

    const rowRe=/<div\s+class=["'][^"']*\bsession-row\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/gi;
    let row;
    while((row=rowRe.exec(part))) {
      const block=row[1];
      const time=stripTags(block.match(/class=["'][^"']*\bsession-time\b[^"']*["'][^>]*>([\s\S]*?)<\//i)?.[1] || '');
      const room=stripTags(block.match(/<strong[^>]*>\s*Sala\s*:\s*([^<]+)<\/strong>/i)?.[1] || '')
        || stripTags(block.match(/class=["'][^"']*\bsession-sala\b[^"']*["'][^>]*>([\s\S]*?)<\//i)?.[1] || '').replace(/^Sala\s*:\s*/i,'');
      const seatsText=stripTags(block.match(/class=["'][^"']*\bsession-seats\b[^"']*["'][^>]*>([\s\S]*?)<\//i)?.[1] || '');
      const availableRaw=seatsText.match(/(\d+)\s*libres?/i)?.[1];
      const available=Number.isFinite(Number(availableRaw)) ? Number(availableRaw) : null;
      if(!/^\d{1,2}:\d{2}$/.test(time) || !room) continue;
      sessions.push({
        title,
        titleKey,
        dateKey,
        startTime:time,
        startAt:canaryWallClockToIso(dateKey,time),
        room:String(room).trim(),
        available,
        availabilityText:seatsText || null,
        source:'zentral-widget'
      });
    }
  }

  return {movies,sessions,dateKey,source:'zentral-widget'};
}

function enrichMovie(local, widget) {
  if(!local || !widget) return local;
  return {
    ...local,
    posterUrl:local.posterUrl || widget.posterUrl || null,
    genres:(local.genres?.length ? local.genres : widget.genres) || [],
    ageRating:local.ageRating || widget.ageRating || null,
    duration:local.duration || widget.duration || null,
    versionText:local.versionText || widget.versionText || null,
    directors:(local.directors?.length ? local.directors : widget.directors) || [],
    zentralWidget:{
      futureLabel:widget.futureLabel || null,
      observedAt:new Date().toISOString()
    }
  };
}

/** Enlaza los contadores del widget con las sesiones autoritativas ya obtenidas de Kinetike. */
export function mergeZentralWidgetAvailability(parsed, widget, observedAt=new Date().toISOString()) {
  if(!parsed || !Array.isArray(parsed.movies) || !Array.isArray(parsed.sessions) || !widget) return parsed;
  const widgetMovies=new Map((widget.movies||[]).map(m=>[normalizeTitle(m.title),m]));
  const movieTitleByKey=new Map();
  parsed.movies=parsed.movies.map(movie=>{
    const titleKey=normalizeTitle(movie.title);
    movieTitleByKey.set(movie.key,titleKey);
    return enrichMovie(movie,widgetMovies.get(titleKey));
  });

  const widgetSessions=new Map();
  for(const row of widget.sessions||[]) {
    const key=`${normalizeTitle(row.title)}|${row.dateKey}|${row.startTime}|${String(row.room||'')}`;
    widgetSessions.set(key,row);
  }

  let matched=0;
  parsed.sessions=parsed.sessions.map(session=>{
    const titleKey=movieTitleByKey.get(session.movieKey) || '';
    const key=`${titleKey}|${canaryDateKey(session.startAt)}|${canaryTime(session.startAt)}|${String(session.room||'')}`;
    const row=widgetSessions.get(key);
    if(!row) return session;
    matched++;
    return {
      ...session,
      available:Number.isFinite(row.available) ? row.available : session.available,
      availabilityUpdatedAt:observedAt,
      availabilitySource:'zentral-widget'
    };
  });
  parsed._widgetMatchedSessions=matched;
  parsed._widgetMovieCount=(widget.movies||[]).length;
  return parsed;
}

function widgetUrlCandidates(rawUrl) {
  const out=[];
  const add=value=>{ if(value && !out.includes(value)) out.push(value); };
  add(rawUrl);
  try {
    const u=new URL(rawUrl);
    const alt=new URL(u.toString());
    alt.hostname=u.hostname.startsWith('www.') ? u.hostname.slice(4) : `www.${u.hostname}`;
    add(alt.toString());
  } catch {}
  return out;
}

async function wakeLazyContent(frame) {
  await frame.evaluate(async()=>{
    const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    const root=document.scrollingElement || document.documentElement || document.body;
    const max=Math.max(root?.scrollHeight || 0,document.body?.scrollHeight || 0);
    const step=Math.max(500,Math.floor((window.innerHeight || 800)*0.8));
    for(let y=0;y<=max;y+=step){
      window.scrollTo(0,y);
      await sleep(90);
    }
    window.scrollTo(0,0);
  }).catch(()=>{});
}

const MOVIES_GRID_XPATH='/html/body/div[4]/div/div/div[2]/div/div/div[5]/div/div/div/div';

async function bestFrameHtml(page) {
  let best={html:'',cards:0,hasGrid:false,url:page.url()};
  for(const frame of page.frames()) {
    try {
      await wakeLazyContent(frame);
      const info=await frame.evaluate((xpath)=>{
        const exact=document.querySelector('#movies-grid');
        const css=exact || document.querySelector('.movies-grid,.billboard');
        let xpathNode=null;
        if(!css) {
          try {
            xpathNode=document.evaluate(xpath,document,null,XPathResult.FIRST_ORDERED_NODE_TYPE,null).singleNodeValue;
          } catch {}
        }
        const root=css || xpathNode;
        const cards=root?.querySelectorAll?.('.movie-card')?.length || document.querySelectorAll('.movie-card').length;
        return {
          // Si encontramos el grid exacto devolvemos ese HTML: evita que wrappers/portales
          // dinámicos oculten el bloque al serializar toda la página.
          html:root?.outerHTML || document.documentElement?.outerHTML || '',
          cards,
          hasGrid:Boolean(root || document.querySelector('#movies-grid,.movies-grid,.billboard'))
        };
      },MOVIES_GRID_XPATH);
      if(info.cards>best.cards || (info.cards===best.cards && info.hasGrid && !best.hasGrid)) {
        best={...info,url:frame.url()};
      }
    } catch {}
  }
  return best;
}

async function browserHtml(url, timeoutMs) {
  let chromium;
  try { ({chromium}=await import('playwright-core')); }
  catch { throw new Error('Falta playwright-core para leer el widget de Zentral.'); }
  const channels=unique([config.kinetikeBrowserChannel,'chrome','msedge'].filter(Boolean));
  const urls=widgetUrlCandidates(url);
  const errors=[];
  for(const channel of channels) {
    let browser;
    try {
      browser=await chromium.launch({headless:true,channel});
      const context=await browser.newContext({
        ignoreHTTPSErrors:true, locale:'es-ES', timezoneId:'Atlantic/Canary',
        viewport:{width:1365,height:1000},
        userAgent:'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36'
      });

      for(const candidate of urls) {
        const page=await context.newPage();
        try {
          await page.goto(candidate,{waitUntil:'domcontentloaded',timeout:timeoutMs});
          // El widget nuevo puede arrancar al entrar en viewport. Un simple page.content()
          // nada más cargar la home devuelve el contenedor todavía vacío.
          await page.waitForLoadState('networkidle',{timeout:Math.min(7000,timeoutMs)}).catch(()=>{});
          await wakeLazyContent(page.mainFrame());
          await page.locator('#movies-grid,.movies-grid,.billboard').first().scrollIntoViewIfNeeded({timeout:2500}).catch(()=>{});
          // El widget se hidrata de forma asíncrona. Probamos varias veces porque en
          // producción el #movies-grid puede existir unos segundos antes que .movie-card.
          let best={html:'',cards:0,hasGrid:false,url:page.url()};
          const deadline=Date.now()+Math.max(8_000,Math.min(timeoutMs,20_000));
          while(Date.now()<deadline && best.cards===0) {
            await page.locator('.movie-card').first().waitFor({state:'attached',timeout:1200}).catch(()=>{});
            best=await bestFrameHtml(page);
            if(best.cards>0) break;
            await page.waitForTimeout(650);
          }
          if(best.cards>0) {
            await browser.close().catch(()=>{});
            return best.html;
          }
          errors.push(`${channel}/${new URL(candidate).hostname}: 0 movie-card${best.hasGrid?' (grid vacío)':''}`);
        } catch(err) {
          errors.push(`${channel}/${candidate}: ${String(err?.message || err).split('\n')[0]}`);
        } finally {
          await page.close().catch(()=>{});
        }
      }
      await browser.close().catch(()=>{});
      browser=null;
    } catch(err) {
      await browser?.close().catch(()=>{});
      errors.push(`${channel}: ${String(err?.message || err).split('\n')[0]}`);
    }
  }
  throw new Error(`No pude renderizar el widget de Zentral. ${errors.slice(-6).join(' | ')}`);
}

export async function fetchZentralWidgetSnapshot({fetchImpl=fetch,browserHtmlImpl=browserHtml,now=Date.now()}={}) {
  if(!config.zentralWidgetEnabled) return {movies:[],sessions:[],dateKey:canaryTodayKey(now),source:'zentral-widget-disabled'};
  const dateKey=canaryTodayKey(now);
  const timeout=Math.max(1500,Number(config.zentralWidgetTimeoutMs || 10000));
  let firstError=null;
  let bestHttp=null;
  for(const candidate of widgetUrlCandidates(config.website)) {
    try {
      const response=await fetchImpl(candidate,{
        headers:{'user-agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36'},
        signal:AbortSignal.timeout(timeout)
      });
      if(!response.ok) throw new Error(`HTTP ${response.status}`);
      const parsed=parseZentralBillboardHtml(await response.text(),{dateKey,baseUrl:candidate});
      if(!bestHttp || parsed.movies.length>bestHttp.movies.length) bestHttp=parsed;
      if(parsed.movies.length && parsed.sessions.length) return {...parsed,source:'Zentral widget HTTP'};
    } catch(err) { firstError ||= err; }
  }

  if(!config.zentralWidgetBrowserFallback) {
    if(bestHttp?.movies?.length) return {...bestHttp,source:'Zentral widget HTTP'};
    if(firstError) throw firstError;
    return {movies:[],sessions:[],dateKey,source:'zentral-widget-empty'};
  }

  const html=await browserHtmlImpl(config.website,Math.max(timeout,15_000));
  const parsed=parseZentralBillboardHtml(html,{dateKey,baseUrl:config.website});
  if(!parsed.movies.length) throw new Error(`El widget de Zentral no devolvió películas${firstError?` (HTTP: ${String(firstError?.message||firstError)})`:''}.`);
  return {...parsed,source:'Zentral widget navegador'};
}
