import fs from 'node:fs/promises';
import path from 'node:path';
import https from 'node:https';
import { URL } from 'node:url';
import { config, ROOT } from './config.js';
import { slugify, unique } from './utils.js';
import { fetchZentralWidgetSnapshot, mergeZentralWidgetAvailability } from './zentral-widget.js';

let localConfig;
let live = { movies: [], sessions: [], updatedAt: null, stale: true, source: 'none', error: null };
const CACHE_FILE = path.join(ROOT, 'data', 'cinema-cache.json');
const HISTORY_FILE = path.join(ROOT, 'data', 'cinema-history.json');
let history = { movies: {}, updatedAt: null };
const posterCache = new Map();

export async function loadCinemaConfig() {
  localConfig = JSON.parse(await fs.readFile(path.join(ROOT, 'data', 'cinema.json'), 'utf8'));
  try {
    const savedHistory = JSON.parse(await fs.readFile(HISTORY_FILE, 'utf8'));
    if (savedHistory && typeof savedHistory === 'object' && savedHistory.movies && typeof savedHistory.movies === 'object') history = savedHistory;
  } catch {}
  try {
    const cached = JSON.parse(await fs.readFile(CACHE_FILE, 'utf8'));
    if (Array.isArray(cached?.movies) && Array.isArray(cached?.sessions) && cached.movies.length) {
      live = { ...cached, stale: true, error: 'Mostrando la última cartelera guardada hasta poder refrescar Kinetike.' };
      await archiveCinemaSnapshot(cached, cached.updatedAt || new Date().toISOString(), { persist: false });
    }
  } catch {}
  return localConfig;
}
export function cinemaConfig() { return localConfig; }
export function cinemaLive() { return live; }
// Solo para tests: permite sembrar una cartelera fija sin depender de
// data/cinema-cache.json (que cambia cada semana y rompía la suite).
export function setCinemaLiveForTests(snapshot) {
  live = { movies: [], sessions: [], updatedAt: null, stale: false, source: 'test', error: null, ...(snapshot || {}) };
  return live;
}
export function cinemaHistory() { return history; }



function isoMin(a, b) {
  if (!a) return b || null;
  if (!b) return a || null;
  return new Date(a).getTime() <= new Date(b).getTime() ? a : b;
}

function isoMax(a, b) {
  if (!a) return b || null;
  if (!b) return a || null;
  return new Date(a).getTime() >= new Date(b).getTime() ? a : b;
}

async function saveHistory() {
  try { await fs.writeFile(HISTORY_FILE, JSON.stringify(history, null, 2), 'utf8'); } catch {}
}

export async function archiveCinemaSnapshot(snapshot, observedAt = new Date().toISOString(), { persist = true } = {}) {
  if (!snapshot || !Array.isArray(snapshot.movies)) return history;
  history ||= { movies: {}, updatedAt: null };
  history.movies ||= {};
  const sessions = Array.isArray(snapshot.sessions) ? snapshot.sessions : [];
  for (const movie of snapshot.movies) {
    if (!movie?.key || !movie?.title) continue;
    const movieSessions = sessions.filter(session => session.movieKey === movie.key || String(session.movieId || '') === String(movie.id || ''));
    const sessionTimes = movieSessions.map(session => session.startAt).filter(Boolean).sort((a,b)=>new Date(a)-new Date(b));
    const old = history.movies[movie.key] || {};
    history.movies[movie.key] = {
      ...old,
      key: movie.key,
      id: movie.id || old.id || movie.key,
      title: movie.title,
      posterUrl: movie.posterUrl || old.posterUrl || null,
      synopsis: movie.synopsis || old.synopsis || '',
      genres: Array.isArray(movie.genres) && movie.genres.length ? movie.genres : (old.genres || []),
      ageRating: movie.ageRating || old.ageRating || null,
      duration: movie.duration || old.duration || null,
      versionText: movie.versionText || old.versionText || null,
      directors: Array.isArray(movie.directors) && movie.directors.length ? movie.directors : (old.directors || []),
      firstSeenAt: old.firstSeenAt || observedAt,
      lastSeenAt: isoMax(old.lastSeenAt, observedAt),
      firstSessionAt: isoMin(old.firstSessionAt, sessionTimes[0] || null),
      lastSessionAt: isoMax(old.lastSessionAt, sessionTimes.at(-1) || null)
    };
  }
  // Mantén el fichero manejable incluso después de años de cartelera.
  const rows = Object.values(history.movies).sort((a,b)=>new Date(b.lastSeenAt || b.lastSessionAt || 0)-new Date(a.lastSeenAt || a.lastSessionAt || 0));
  if (rows.length > 750) history.movies = Object.fromEntries(rows.slice(0,750).map(row=>[row.key,row]));
  history.updatedAt = observedAt;
  if (persist) await saveHistory();
  return history;
}

export function isUsableMovieTitle(value='') {
  const title=String(value || '').replace(/\s+/g,' ').trim();
  if(!title) return false;
  if(/^[-–—_.·•:;]+$/.test(title)) return false;
  if(/^pel[ií]cula(?:\s+\d+)?$/i.test(title)) return false;
  if(/^sala\s*:?\s*\d+$/i.test(title)) return false;
  if(/^\+?\d{1,2}$/.test(title)) return false;
  if(/^\d{1,2}:\d{2}(?:\s*[-·]\s*\d{1,2}:\d{2})*$/.test(title)) return false;
  return /[\p{L}\p{N}]/u.test(title);
}

export function isUsableMoviePosterUrl(value='') {
  const url=String(value || '').trim();
  if(!url) return false;
  // Recursos de interfaz que Kinetike mezcla dentro del mismo panel y que
  // nunca deben convertirse en el póster enviado por WhatsApp.
  if(/(?:clasificacion|libre(?:_|\.)|seleccionado(?:_|\.)|minusvalido|logos?_cines?|fondo_generico|\/icons?\/)/i.test(url)) return false;
  return true;
}

function fallbackMovieMetadata(movie, previousSnapshot=live, archive=history) {
  const id=String(movie?.id || '');
  const key=String(movie?.key || '');
  const previous=(previousSnapshot?.movies || []).find(item =>
    (id && String(item?.id || '')===id) || (key && String(item?.key || '')===key)
  );
  const archived=(archive?.movies && (archive.movies[key] || Object.values(archive.movies).find(item=>id && String(item?.id || '')===id))) || null;
  return previous || archived || null;
}

export function repairMovieMetadata(parsed, previousSnapshot=live, archive=history) {
  if(!parsed || !Array.isArray(parsed.movies)) return parsed;
  parsed.movies=parsed.movies.map(movie=>{
    const fallback=fallbackMovieMetadata(movie,previousSnapshot,archive);
    const title=isUsableMovieTitle(movie?.title)
      ? String(movie.title).replace(/\s+/g,' ').trim()
      : (isUsableMovieTitle(fallback?.title) ? fallback.title : movie?.title);
    const posterUrl=isUsableMoviePosterUrl(movie?.posterUrl)
      ? movie.posterUrl
      : (isUsableMoviePosterUrl(fallback?.posterUrl) ? fallback.posterUrl : null);
    return {
      ...movie,
      title,
      posterUrl,
      synopsis:movie?.synopsis || fallback?.synopsis || '',
      ageRating:movie?.ageRating || fallback?.ageRating || null,
      duration:movie?.duration || fallback?.duration || null,
      versionText:movie?.versionText || fallback?.versionText || null,
      genres:(movie?.genres?.length ? movie.genres : fallback?.genres) || [],
      directors:(movie?.directors?.length ? movie.directors : fallback?.directors) || []
    };
  });
  return parsed;
}

function normalizeMovie(raw) {
  const title = String(raw.title || raw.name || '').trim();
  if (!title) return null;
  return {
    id: String(raw.id || raw.movieId || slugify(title)),
    key: slugify(raw.id || raw.movieId || title),
    title,
    posterUrl: raw.posterUrl || raw.poster || null,
    synopsis: raw.synopsis || raw.description || '',
    genres: unique(Array.isArray(raw.genres) ? raw.genres.map(String) : String(raw.genre || '').split(/[,/]/).map(s=>s.trim())),
    ageRating: raw.ageRating || raw.rating || null,
    duration: raw.duration || null,
    trailerUrl: raw.trailerUrl || null,
    versionText: raw.versionText || raw.version || null,
    directors: unique(Array.isArray(raw.directors) ? raw.directors.map(String).map(x=>x.trim()).filter(Boolean) : []),
    purchaseUrl: raw.purchaseUrl || null
  };
}

export function nullableSeatCount(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function normalizeSession(raw, movieMap) {
  const movieIdRaw = String(raw.movieId || raw.filmId || raw.movie || '');
  const movie = movieMap.get(movieIdRaw) || [...movieMap.values()].find(m => m.title.toLowerCase() === movieIdRaw.toLowerCase());
  if (!movie) return null;
  const startAt = raw.startAt || raw.datetime || raw.start || null;
  if (!startAt) return null;
  return {
    id: String(raw.id || `${movie.key}-${startAt}-${raw.room || ''}`),
    movieKey: movie.key,
    movieId: movie.id,
    startAt,
    room: raw.room != null ? String(raw.room) : null,
    purchaseUrl: normalizeKinetikePurchaseUrl(raw.purchaseUrl || raw.buyUrl || movie.purchaseUrl || null),
    onlineSalesOpen: raw.onlineSalesOpen !== false,
    sold: nullableSeatCount(raw.seatsSold),
    available: nullableSeatCount(raw.seatsAvailable)
  };
}

function parsePayload(payload) {
  const movieRaw = Array.isArray(payload) ? payload : (payload.movies || payload.films || []);
  const movies = movieRaw.map(normalizeMovie).filter(Boolean);
  const map = new Map();
  for (const m of movies) { map.set(m.id, m); map.set(m.key, m); }
  let sessionRaw = payload.sessions || [];
  if (!sessionRaw.length) {
    for (const raw of movieRaw) {
      const nm = normalizeMovie(raw); if (!nm) continue;
      for (const s of (raw.sessions || raw.showtimes || [])) sessionRaw.push({ ...s, movieId: raw.id || raw.movieId || nm.id });
    }
  }
  const sessions = sessionRaw.map(s => normalizeSession(s, map)).filter(Boolean)
    .sort((a,b) => new Date(a.startAt) - new Date(b.startAt));
  return { movies, sessions };
}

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

function stripTags(s='') { return decodeHtml(String(s).replace(/<[^>]*>/g,' ')).replace(/\s+/g,' ').trim(); }

function kinetikeViewsBase() {
  // Kinetike sirve cartelera/compra dentro de /views/.
  // Aceptamos tanto KINETIKE_BASE=https://host:83 como .../views/
  // para evitar enlaces rotos tipo https://host:83/numEntradas.aspx.
  try {
    if (config.kinetikeUrl) {
      const fromPage = new URL(config.kinetikeUrl);
      const marker = '/views/';
      const idx = fromPage.pathname.toLowerCase().indexOf(marker);
      if (idx >= 0) {
        fromPage.pathname = fromPage.pathname.slice(0, idx + marker.length);
        fromPage.search = '';
        fromPage.hash = '';
        return fromPage.toString();
      }
    }
  } catch {}

  try {
    const u = new URL(config.kinetikeBase || 'https://kinetike.com:83/views/');
    let path = u.pathname || '/';
    if (!/\/views\/?$/i.test(path)) {
      path = `${path.replace(/\/+$/, '')}/views/`;
    } else if (!path.endsWith('/')) {
      path += '/';
    }
    u.pathname = path;
    u.search = '';
    u.hash = '';
    return u.toString();
  } catch {
    return 'https://kinetike.com:83/views/';
  }
}

function absoluteKinetike(relative) {
  try { return new URL(relative, kinetikeViewsBase()).toString(); }
  catch { return relative; }
}

export function normalizeKinetikePurchaseUrl(raw, fallback = {}) {
  const value = decodeHtml(String(raw || '')).trim();
  const pick = (key, regex) => value.match(regex)?.[1] || fallback[key] || null;
  const params = {
    movieId: pick('movieId', /(?:[?&]|\b)idPelicula=(\d+)/i),
    cinema: pick('cinema', /(?:[?&]|\b)cine=([^&"'\s)]+)/i) || config.kinetikeCine,
    date: pick('date', /(?:[?&]|\b)fecha=(\d{1,2}\/\d{1,2}\/\d{4})/i),
    startTime: pick('startTime', /(?:[?&]|\b)hora=(\d{1,2}:\d{2})/i),
    room: pick('room', /(?:[?&]|\b)sala=(\d+)/i)
  };
  if (params.movieId && params.date && params.startTime && params.room) return makePurchaseUrl(params);

  if (/^https?:\/\//i.test(value)) {
    try {
      const u = new URL(value);
      if (/\/numEntradas\.aspx$/i.test(u.pathname) && !/\/views\/numEntradas\.aspx$/i.test(u.pathname)) {
        const base = new URL(kinetikeViewsBase());
        u.protocol = base.protocol;
        u.host = base.host;
        u.pathname = `${base.pathname.replace(/\/+$/, '')}/numEntradas.aspx`;
      }
      return u.toString();
    } catch {}
  }

  const relative = value.match(/numEntradas\.aspx\?[^"'\s)]+/i)?.[0];
  return relative ? absoluteKinetike(relative) : null;
}

// Convierte una fecha/hora escrita en hora canaria a ISO UTC sin depender de la zona horaria de Windows.
function canaryWallClockToIso(ddmmyyyy, hhmm) {
  const [d,m,y] = String(ddmmyyyy).split('/').map(Number);
  const [hh,mm] = String(hhmm).split(':').map(Number);
  if (![d,m,y,hh,mm].every(Number.isFinite)) return null;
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

function titleForMovieId(html, movieId) {
  const escaped = String(movieId).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const patterns = [
    new RegExp(`<img[^>]*alt=["']([^"']+)["'][^>]*sesionesFuturas\\.aspx\\?idPelicula=${escaped}\\b[^>]*>`, 'i'),
    new RegExp(`<img[^>]*sesionesFuturas\\.aspx\\?idPelicula=${escaped}\\b[^>]*alt=["']([^"']+)["'][^>]*>`, 'i')
  ];
  for (const re of patterns) { const m=html.match(re); if(m?.[1]) return stripTags(m[1]); }

  const needle = `sesionesFuturas.aspx?idPelicula=${movieId}`;
  const pos = html.indexOf(needle);
  if (pos >= 0) {
    const block = html.slice(Math.max(0,pos-1800), Math.min(html.length,pos+2200));
    const spans = [...block.matchAll(/<span[^>]*class=["'][^"']*info_negrita[^"']*["'][^>]*>([\s\S]*?)<\/span>/gi)]
      .map(x=>stripTags(x[1])).filter(x=>x && !/^SALA\s+\d+/i.test(x));
    if (spans.length) return spans[0];
    const alts = [...block.matchAll(/alt=["']([^"']+)["']/gi)].map(x=>stripTags(x[1])).filter(Boolean);
    if (alts.length) return alts[0];
  }
  return `Película ${movieId}`;
}

function posterForMovieId(html, movieId) {
  const needle = `sesionesFuturas.aspx?idPelicula=${movieId}`;
  const pos = html.indexOf(needle);
  if (pos < 0) return null;
  const block = html.slice(Math.max(0,pos-1500), Math.min(html.length,pos+1000));
  const imgs=[...block.matchAll(/<img[^>]*src=["']([^"']+)["'][^>]*>/gi)];
  const likely=imgs.find(x=>/Imagenes\/peliculas/i.test(x[1])) || imgs[0];
  return likely ? absoluteKinetike(decodeHtml(likely[1])) : null;
}


function synopsisForMovieId(html, movieId) {
  const needle = `sesionesFuturas.aspx?idPelicula=${movieId}`;
  const pos = html.indexOf(needle);
  if (pos < 0) return '';
  const block = html.slice(Math.max(0,pos-1800), Math.min(html.length,pos+1800));
  const img = block.match(/<img[^>]*(?:title=["']([^"']+)["'])[^>]*>/i);
  const text = img?.[1] ? stripTags(img[1]) : '';
  // Evita reutilizar el propio título como sinopsis.
  const title = titleForMovieId(html,movieId);
  return text && text.toLowerCase() !== String(title||'').toLowerCase() ? text : '';
}

function ageRatingForMovieId(html, movieId) {
  const needle = `sesionesFuturas.aspx?idPelicula=${movieId}`;
  const pos = html.indexOf(needle);
  if (pos < 0) return null;
  const block = html.slice(Math.max(0,pos-700), Math.min(html.length,pos+2800));
  const m = block.match(/Clasificacion([^./"'<>\s]+)\.(?:png|jpe?g|webp)/i);
  if(!m) return null;
  const raw=decodeHtml(m[1]).replace(/[_-]/g,' ').trim();
  if(/^tp$/i.test(raw) || /todos/i.test(raw)) return 'Todos los públicos';
  const n=raw.match(/\d{1,2}/)?.[0];
  return n ? `+${n}` : raw;
}
function durationForMovieId(html, movieId) {
  const needle = `sesionesFuturas.aspx?idPelicula=${movieId}`;
  const pos = html.indexOf(needle);
  if (pos < 0) return null;
  const block = stripTags(html.slice(Math.max(0,pos-500), Math.min(html.length,pos+2500)));
  const m=block.match(/\b(\d{2,3})\s*min\.?\b/i);
  return m ? `${m[1]} min` : null;
}

export function parseKinetikeHtml(rawHtml) {
  const html = decodeHtml(rawHtml);
  const sessionRe = /numEntradas\.aspx\?idPelicula=(\d+)&cine=([^&"'<>\s]+)&fecha=(\d{1,2}\/\d{1,2}\/\d{4})&hora=(\d{1,2}:\d{2})&sala=([^&"'<>\s)]+)/gi;
  const sessionRows=[];
  const ids=new Set();
  let m;
  while((m=sessionRe.exec(html))) {
    const [full,movieId,cine,fecha,hora,sala] = m;
    if (String(cine).toUpperCase() !== String(config.kinetikeCine).toUpperCase()) continue;
    ids.add(movieId);
    const startAt=canaryWallClockToIso(fecha,hora);
    if(!startAt) continue;
    sessionRows.push({
      movieId,
      startAt,
      room:String(sala),
      purchaseUrl:absoluteKinetike(full),
      onlineSalesOpen:true
    });
  }

  // También descubrimos películas aunque hoy no tengan una sesión visible.
  const movieLinkRe = /sesionesFuturas\.aspx\?idPelicula=(\d+)&cine=([^&"'<>\s]+)/gi;
  while((m=movieLinkRe.exec(html))) if(String(m[2]).toUpperCase()===String(config.kinetikeCine).toUpperCase()) ids.add(m[1]);

  const movies=[...ids].map(id=>({
    id,
    title:titleForMovieId(html,id),
    posterUrl:posterForMovieId(html,id),
    synopsis:synopsisForMovieId(html,id),
    ageRating:ageRatingForMovieId(html,id),
    duration:durationForMovieId(html,id),
    genres:[]
  }));
  return parsePayload({movies,sessions:sessionRows});
}

function mergeParsed(parts) {
  const movieMap=new Map();
  const sessionMap=new Map();
  for(const p of parts) {
    for(const m of p.movies||[]) {
      const old=movieMap.get(m.id);
      movieMap.set(m.id, old ? {
        ...old,...m,
        title: !/^Película\s+\d+$/i.test(m.title||'') ? m.title : old.title,
        posterUrl:m.posterUrl||old.posterUrl,
        synopsis:m.synopsis||old.synopsis,
        ageRating:m.ageRating||old.ageRating,
        duration:m.duration||old.duration,
        directors:(m.directors?.length ? m.directors : old.directors) || []
      } : m);
    }
    for(const s of p.sessions||[]) sessionMap.set(`${s.movieId}|${s.startAt}|${s.room||''}`,s);
  }
  const movies=[...movieMap.values()];
  const keyById=new Map(movies.map(m=>[m.id,m.key]));
  const sessions=[...sessionMap.values()].map(s=>({...s,movieKey:keyById.get(s.movieId)||s.movieKey})).sort((a,b)=>new Date(a.startAt)-new Date(b.startAt));
  return {movies,sessions};
}

function cookieHeader(jar) { return [...jar.entries()].map(([k,v])=>`${k}=${v}`).join('; '); }
function absorbCookies(headers,jar) {
  const list = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
  for(const line of list) {
    const first=String(line).split(';',1)[0]; const eq=first.indexOf('=');
    if(eq>0) jar.set(first.slice(0,eq),first.slice(eq+1));
  }
}

async function httpsText(url,{method='GET',headers={},body=null,jar=new Map(),redirects=0}={}) {
  if(redirects>6) throw new Error('Demasiadas redirecciones de Kinetike');
  const u=new URL(url);
  return await new Promise((resolve,reject)=>{
    const req=https.request({
      protocol:u.protocol, hostname:u.hostname, port:u.port||443,
      path:`${u.pathname}${u.search}`, method,
      rejectUnauthorized:false,
      headers:{
        'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/153 Safari/537.36',
        'Accept':'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
        'Accept-Language':'es-ES,es;q=0.9',
        ...(jar.size?{'Cookie':cookieHeader(jar)}:{}),
        ...headers
      }
    },res=>{
      const set=Array.isArray(res.headers['set-cookie'])?res.headers['set-cookie']:[];
      for(const line of set){ const first=String(line).split(';',1)[0]; const eq=first.indexOf('='); if(eq>0) jar.set(first.slice(0,eq),first.slice(eq+1)); }
      const status=res.statusCode||0;
      if(status>=300&&status<400&&res.headers.location){
        res.resume();
        const next=new URL(res.headers.location,u).toString();
        httpsText(next,{method:'GET',headers:{},body:null,jar,redirects:redirects+1}).then(resolve,reject); return;
      }
      const chunks=[]; res.on('data',c=>chunks.push(c)); res.on('end',()=>{
        const buf=Buffer.concat(chunks);
        const ct=String(res.headers['content-type']||'');
        const charset=(ct.match(/charset=([^;\s]+)/i)?.[1]||'utf-8').replace(/["']/g,'').toLowerCase();
        let text;
        try { text=new TextDecoder(charset).decode(buf); } catch { text=buf.toString('utf8'); }
        if(status<200||status>=300) return reject(new Error(`Kinetike HTTP ${status}`));
        resolve({text,url:u.toString(),status,jar,headers:res.headers});
      });
    });
    req.setTimeout(18000,()=>req.destroy(new Error('Timeout conectando con Kinetike')));
    req.on('error',reject);
    if(body) req.write(body);
    req.end();
  });
}


async function httpsBuffer(url,{redirects=0}={}) {
  if(redirects>5) throw new Error('Demasiadas redirecciones descargando el póster');
  const u=new URL(url);
  return await new Promise((resolve,reject)=>{
    const req=https.request({
      protocol:u.protocol, hostname:u.hostname, port:u.port||443, path:`${u.pathname}${u.search}`,
      method:'GET', rejectUnauthorized:false,
      headers:{'User-Agent':'Mozilla/5.0','Accept':'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8'}
    },res=>{
      const status=res.statusCode||0;
      if(status>=300&&status<400&&res.headers.location){
        res.resume();
        return httpsBuffer(new URL(res.headers.location,u).toString(),{redirects:redirects+1}).then(resolve,reject);
      }
      if(status<200||status>=300){ res.resume(); return reject(new Error(`Póster HTTP ${status}`)); }
      const chunks=[]; let size=0;
      res.on('data',c=>{ size+=c.length; if(size<=8*1024*1024) chunks.push(c); });
      res.on('end',()=>{
        if(size>8*1024*1024) return reject(new Error('Póster demasiado grande'));
        resolve({buffer:Buffer.concat(chunks),contentType:String(res.headers['content-type']||'image/jpeg')});
      });
    });
    req.setTimeout(12000,()=>req.destroy(new Error('Timeout descargando póster')));
    req.on('error',reject); req.end();
  });
}

export async function posterAttachment(movie) {
  if(!movie?.posterUrl || !isUsableMoviePosterUrl(movie.posterUrl)) return null;
  const cached=posterCache.get(movie.posterUrl);
  if(cached && Date.now()-cached.at < 6*60*60*1000) {
    return { attachment:cached.buffer, name:cached.name, url:`attachment://${cached.name}` };
  }
  try {
    const {buffer,contentType}=await httpsBuffer(movie.posterUrl);
    const ext=/png/i.test(contentType)?'png':/webp/i.test(contentType)?'webp':'jpg';
    const name=`poster-${movie.key}.${ext}`;
    posterCache.set(movie.posterUrl,{buffer,name,at:Date.now()});
    if(posterCache.size>30) posterCache.delete(posterCache.keys().next().value);
    return { attachment:buffer, name, url:`attachment://${name}` };
  } catch {
    return { attachment:null, name:null, url:movie.posterUrl };
  }
}


function normalizeClassification(raw) {
  const v=String(raw || '').replace(/[_-]/g,' ').trim();
  if(!v) return null;
  if(/^tp$/i.test(v) || /todos/i.test(v)) return 'Todos los públicos';
  const n=v.match(/\d{1,2}/)?.[0];
  return n ? `+${n}` : v;
}

function makePurchaseUrl({movieId,date,startTime,room,cinema}) {
  const u=new URL('numEntradas.aspx',kinetikeViewsBase());
  u.searchParams.set('idPelicula',String(movieId));
  u.searchParams.set('cine',String(cinema || config.kinetikeCine));
  u.searchParams.set('fecha',String(date));
  u.searchParams.set('hora',String(startTime));
  u.searchParams.set('sala',String(room));
  return u.toString();
}

async function launchKinetikeBrowser() {
  let chromium;
  try { ({chromium}=await import('playwright-core')); }
  catch { throw new Error('Falta playwright-core. Ejecuta npm install en la carpeta del bot.'); }
  const channels=unique([config.kinetikeBrowserChannel,'chrome','msedge'].filter(Boolean));
  const errors=[];
  for(const channel of channels) {
    try {
      const browser=await chromium.launch({headless:true,channel});
      return {browser,channel};
    } catch(err) {
      errors.push(`${channel}: ${String(err?.message || err).split('\n')[0]}`);
    }
  }
  throw new Error(`No pude abrir Chrome/Edge para leer Kinetike. ${errors.join(' | ')}`);
}

async function extractKinetikeBrowserPage(page) {
  return page.evaluate(() => {
    const date=document.querySelector('#lblContFecha')?.textContent?.trim() || null;
    const movies=[];
    const clean=(v='')=>String(v).replace(/\s+/g,' ').trim();

    for(const panel of document.querySelectorAll('.panel_peli')) {
      const panelHtml=String(panel.innerHTML || '').replace(/&amp;/gi,'&');
      const movieId=panelHtml.match(/sesionesFuturas\.aspx\?idPelicula=(\d+)/i)?.[1]
        || panelHtml.match(/numEntradas\.aspx\?idPelicula=(\d+)/i)?.[1]
        || null;
      if(!movieId) continue;

      const usableTitle=value=>{
        const t=clean(value);
        if(!t || /^[-–—_.·•:;]+$/.test(t)) return false;
        if(/^pel[ií]cula(?:\s+\d+)?$/i.test(t)) return false;
        if(/^SALA\s*:?\s*\d+$/i.test(t)) return false;
        if(/^\+?\d{1,2}$/.test(t)) return false;
        if(/^\d{1,2}:\d{2}(?:\s*[-·]\s*\d{1,2}:\d{2})*$/.test(t)) return false;
        return /[A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9]/.test(t);
      };
      const usablePoster=value=>{
        const src=String(value || '');
        if(!src) return false;
        return !/(?:clasificacion|libre(?:_|\.)|seleccionado(?:_|\.)|minusvalido|logos?_cines?|fondo_generico|\/icons?\/)/i.test(src);
      };

      // Kinetike mete varios <input type=image> dentro del panel (clasificación,
      // accesibilidad, etc.). Elegir simplemente el primero puede convertir el
      // icono +16 en el póster y su alt="-" en el título. Priorizamos el
      // recurso real de /Imagenes/peliculas/ o el control que navega a la ficha.
      const imageControls=[...panel.querySelectorAll('input[type="image"], img')];
      const poster=imageControls.find(el=>{
        const src=el.currentSrc || el.src || el.getAttribute('src') || '';
        const onclick=el.getAttribute('onclick') || '';
        return /(?:Imagenes\/peliculas|\/img\/carteles)\//i.test(src)
          || /sesionesFuturas\.aspx\?idPelicula=/i.test(onclick);
      }) || imageControls.find(el=>usablePoster(el.currentSrc || el.src || el.getAttribute('src') || '')) || null;

      const titleCandidates=[
        poster?.getAttribute?.('alt') || '',
        ...[...panel.querySelectorAll('.info_negrita,.movie-title,[class*="titulo"],[class*="title"]')]
          .map(x=>x.textContent || '')
      ].map(clean);
      const title=titleCandidates.find(usableTitle) || `Película ${movieId}`;

      const fullText=panel.innerText || '';
      const duration=fullText.match(/(\d{2,3})\s*min\.?/i)?.[1] || null;
      const imageRaw=poster ? (poster.currentSrc || poster.src || poster.getAttribute('src') || null) : null;
      const image=usablePoster(imageRaw) ? imageRaw : null;
      const posterTitle=clean(poster?.getAttribute?.('title') || '');
      const synopsis=posterTitle && posterTitle.toLowerCase()!==title.toLowerCase() ? posterTitle : '';

      const classSrc=[...panel.querySelectorAll('img')]
        .map(img=>img.getAttribute('src') || '')
        .find(src=>/Clasificacion/i.test(src));
      const classification=classSrc?.match(/Clasificacion([^/.]+)\.(?:png|jpe?g|webp)/i)?.[1] || null;

      let versionText=null;
      for(const block of panel.querySelectorAll('.infoPeliSesion')) {
        const lines=(block.innerText || '').split(/\r?\n/).map(clean).filter(Boolean);
        const candidate=lines.find(value =>
          !/^\d+\s*min\.?$/i.test(value) &&
          !/^SALA\s+\d+/i.test(value) &&
          !/^\d{1,2}:\d{2}(?:\s*[-·]\s*\d{1,2}:\d{2})*$/i.test(value)
        );
        if(candidate) { versionText=candidate; break; }
      }

      // Kinetike convierte/cierra el enlace de compra cuando queda poco para la
      // sesión. Para el panel EN DIRECTO necesitamos conservar también esas
      // horas aunque ya no exista a[title="Comprar"].
      const sessionMap=new Map();
      const addSession=(session)=>{
        if(!session?.movieId || !session?.date || !session?.startTime || !session?.room) return;
        const key=`${session.room}|${session.startTime}`;
        const old=sessionMap.get(key);
        // Si tenemos versión comprable y cerrada de la misma sesión, gana la comprable.
        if(!old || session.onlineSalesOpen) sessionMap.set(key,session);
      };

      for(const link of panel.querySelectorAll('a[title="Comprar"]')) {
        const href=String(link.getAttribute('href') || '').replace(/&amp;/gi,'&');
        const id=href.match(/idPelicula=(\d+)/i)?.[1] || movieId;
        const cinema=href.match(/cine=([^&"'\\]+)/i)?.[1] || null;
        const sessionDate=href.match(/fecha=(\d{1,2}\/\d{1,2}\/\d{4})/i)?.[1] || date;
        const startTime=href.match(/hora=(\d{1,2}:\d{2})/i)?.[1] || clean(link.textContent || '');
        const room=href.match(/sala=(\d+)/i)?.[1] || null;
        if(!id || !sessionDate || !/^\d{1,2}:\d{2}$/.test(startTime) || !room) continue;
        addSession({movieId:id,cinema,date:sessionDate,startTime,room,purchaseUrl:href,onlineSalesOpen:true});
      }

      // Horas visibles sin enlace (venta online cerrada). Leemos por bloque/SALA.
      for(const block of panel.querySelectorAll('.infoPeliSesion')) {
        const blockText=clean(block.innerText || '');
        const roomChunks=[...blockText.matchAll(/SALA\s*(\d+)([\s\S]*?)(?=SALA\s*\d+|$)/gi)];
        for(const match of roomChunks) {
          const room=match[1];
          const times=[...String(match[2]||'').matchAll(/\b(\d{1,2}:\d{2})\b/g)].map(x=>x[1]);
          for(const startTime of times) {
            addSession({
              movieId,
              cinema:null,
              date,
              startTime,
              room,
              purchaseUrl:null,
              onlineSalesOpen:false
            });
          }
        }
      }

      const sessions=[...sessionMap.values()];
      if(movieId) movies.push({movieId,title,duration,image,synopsis,classification,versionText,sessions});
    }
    return {date,movies};
  });
}

async function refreshFromKinetikeBrowser() {
  const {browser,channel}=await launchKinetikeBrowser();
  try {
    const context=await browser.newContext({
      ignoreHTTPSErrors:true,
      locale:'es-ES',
      timezoneId:'Atlantic/Canary',
      viewport:{width:1280,height:900},
      userAgent:'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/153 Safari/537.36'
    });
    const page=await context.newPage();
    await page.goto(config.kinetikeUrl,{waitUntil:'domcontentloaded',timeout:45_000});
    await page.waitForSelector('#lblContFecha',{timeout:30_000});
    await page.waitForSelector('.panel_peli',{timeout:30_000});

    const days=[];
    for(let i=0;i<config.kinetikeSyncDays;i++) {
      await page.waitForTimeout(i===0?1000:500);
      const data=await extractKinetikeBrowserPage(page);
      if(data.movies.length) days.push(data);
      console.log(`[KINETIKE] ${data.date || '?'} · ${data.movies.length} películas · navegador ${channel}`);
      if(i>=config.kinetikeSyncDays-1) break;
      const oldDate=data.date;
      const hasNext=await page.$('#imgSiguiente');
      if(!hasNext) break;
      const clicked=await page.evaluate(()=>{const el=document.querySelector('#imgSiguiente'); if(!el) return false; el.click(); return true;}).catch(()=>false);
      if(!clicked) break;
      await page.waitForFunction(previous=>{
        const current=document.querySelector('#lblContFecha')?.textContent?.trim();
        return current && current!==previous;
      },oldDate,{timeout:20_000}).catch(()=>{});
      await page.waitForSelector('.panel_peli',{timeout:20_000}).catch(()=>{});
    }

    const movieMap=new Map();
    const sessions=[];
    for(const day of days) {
      for(const raw of day.movies) {
        const id=String(raw.movieId);
        const old=movieMap.get(id) || {};
        movieMap.set(id,{
          id,
          title:isUsableMovieTitle(raw.title) ? raw.title : (isUsableMovieTitle(old.title) ? old.title : `Película ${id}`),
          posterUrl:isUsableMoviePosterUrl(raw.image) ? raw.image : (isUsableMoviePosterUrl(old.posterUrl) ? old.posterUrl : null),
          synopsis:raw.synopsis || old.synopsis || '',
          ageRating:normalizeClassification(raw.classification) || old.ageRating || null,
          duration:raw.duration ? `${raw.duration} min` : (old.duration || null),
          versionText:raw.versionText || old.versionText || null,
          genres:old.genres || []
        });
        for(const ses of raw.sessions) {
          const startAt=canaryWallClockToIso(ses.date,ses.startTime);
          if(!startAt) continue;
          sessions.push({
            movieId:id,
            startAt,
            room:String(ses.room),
            purchaseUrl:ses.onlineSalesOpen===false ? null : (normalizeKinetikePurchaseUrl(ses.purchaseUrl, ses) || makePurchaseUrl(ses)),
            onlineSalesOpen:ses.onlineSalesOpen !== false
          });
        }
      }
    }

    const parsed=parsePayload({movies:[...movieMap.values()],sessions});
    const dedup=new Map();
    for(const ses of parsed.sessions) dedup.set(`${ses.movieId}|${ses.startAt}|${ses.room}`,ses);
    parsed.sessions=[...dedup.values()].sort((a,b)=>new Date(a.startAt)-new Date(b.startAt));
    if(!parsed.movies.length) throw new Error('El navegador abrió Kinetike, pero no detectó películas.');
    if(!parsed.sessions.length) throw new Error('El navegador abrió Kinetike, pero no detectó enlaces de sesiones.');
    parsed._source=`Kinetike navegador (${channel})`;
    return parsed;
  } finally {
    await browser.close().catch(()=>{});
  }
}

async function refreshFromKinetike() {
  let browserError=null;
  try {
    return await refreshFromKinetikeBrowser();
  } catch(err) {
    browserError=err;
    console.warn('[KINETIKE BROWSER]',String(err?.message || err));
  }

  try {
    const parsed=await refreshFromKinetikeHttp();
    parsed._source='Kinetike HTTP fallback';
    return parsed;
  } catch(err) {
    const a=String(browserError?.message || browserError || 'sin detalle');
    const b=String(err?.message || err || 'sin detalle');
    throw new Error(`Kinetike navegador: ${a} | fallback HTTP: ${b}`);
  }
}

async function refreshFromKinetikeHttp() {
  const jar=new Map();
  const first=await httpsText(config.kinetikeUrl,{jar});
  const parsedParts=[parseKinetikeHtml(first.text)];

  // Si la portada no trae todo, consultamos la página de futuras sesiones de cada película.
  const ids=parsedParts[0].movies.map(m=>m.id).slice(0,25);
  for(const id of ids) {
    try {
      const url=new URL(`sesionesFuturas.aspx?idPelicula=${encodeURIComponent(id)}&cine=${encodeURIComponent(config.kinetikeCine)}`,config.kinetikeBase).toString();
      const r=await httpsText(url,{jar});
      parsedParts.push(parseKinetikeHtml(r.text));
    } catch {}
  }

  // Algunos despliegues cargan el contenido inicial mediante WebMethod.
  if(!mergeParsed(parsedParts).sessions.length) {
    try {
      const endpoint=new URL('peliculas.aspx/getDataInit',config.kinetikeBase).toString();
      const r=await httpsText(endpoint,{method:'POST',jar,headers:{'Content-Type':'application/json; charset=UTF-8','Accept':'application/json, text/javascript, */*; q=0.01','X-Requested-With':'XMLHttpRequest'},body:'{}'});
      let body=r.text;
      try { const obj=JSON.parse(body); body=typeof obj?.d==='string'?obj.d:JSON.stringify(obj); } catch {}
      parsedParts.push(parseKinetikeHtml(body));
    } catch {}
  }

  const merged=mergeParsed(parsedParts);
  if(!merged.movies.length) throw new Error('Kinetike respondió, pero no pude detectar películas.');
  if(!merged.sessions.length) throw new Error('Kinetike respondió, pero no pude detectar sesiones comprables.');
  return merged;
}

async function saveCache() {
  try { await fs.writeFile(CACHE_FILE,JSON.stringify(live,null,2),'utf8'); } catch {}
}

function retentionDurationMinutes(movie) {
  const found=String(movie?.duration||'').match(/(\d{2,3})/);
  const minutes=found ? Number(found[1]) : 180;
  // Evita conservar por accidente una sesión durante horas por un dato corrupto.
  return Math.max(30,Math.min(240,minutes));
}

export function preserveClosedAndRunningSessions(parsed, previous, now=Date.now(), cutoffMinutes=config.onlineSalesCutoffMinutes) {
  if(!previous?.sessions?.length) return parsed;

  const freshMovies=new Map((parsed.movies||[]).map(movie=>[movie.key,movie]));
  const previousMovies=new Map((previous.movies||[]).map(movie=>[movie.key,movie]));
  const sessionKey=session=>`${session.movieKey||session.movieId||''}|${session.startAt}|${session.room||''}`;
  const merged=new Map((parsed.sessions||[]).map(session=>[sessionKey(session),session]));
  const cutoffMs=Math.max(0,Number(cutoffMinutes)||0)*60_000;

  for(const session of previous.sessions) {
    const key=sessionKey(session);
    if(merged.has(key)) continue;

    const start=new Date(session.startAt).getTime();
    if(!Number.isFinite(start)) continue;

    const movie=freshMovies.get(session.movieKey) || previousMovies.get(session.movieKey);
    const end=start + retentionDurationMinutes(movie)*60_000;

    // Kinetike suele retirar el enlace al entrar en la ventana de cierre.
    // Si la sesión ya estaba verificada, la conservamos desde ese momento
    // hasta su final estimado para que EN DIRECTO no diga "finalizado".
    const enteredClosedWindow=start <= now + cutoffMs;
    const notFinished=now < end;
    if(!enteredClosedWindow || !notFinished) continue;

    if(movie && !freshMovies.has(movie.key)) {
      parsed.movies.push(movie);
      freshMovies.set(movie.key,movie);
    }

    merged.set(key,{
      ...session,
      onlineSalesOpen:false
    });
  }

  parsed.sessions=[...merged.values()].sort((a,b)=>new Date(a.startAt)-new Date(b.startAt));
  return parsed;
}

export async function refreshCinema() {
  try {
    let parsed;
    let source;
    if (config.cinemaDataUrl) {
      const res = await fetch(config.cinemaDataUrl, { headers: { 'user-agent': 'ZentralCommunityBot/2.2' }, signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(`Feed JSON HTTP ${res.status}`);
      parsed = parsePayload(await res.json());
      if (!parsed.movies.length) throw new Error('El feed JSON no contiene películas válidas');
      source = config.cinemaDataUrl;
    } else {
      parsed = await refreshFromKinetike();
      source = parsed._source || 'Kinetike directo';
    }
    // Nunca permitas que un cambio de markup de Kinetike sustituya metadatos
    // buenos por recursos de UI (ej. icono +16 como póster o alt="-" como título).
    parsed = repairMovieMetadata(parsed, live, history);

    // El nuevo widget público de Zentral expone metadatos y, cuando están
    // disponibles, contadores de butacas libres por sesión. Es complementario:
    // Kinetike sigue mandando en fecha/hora/sala/venta y el widget solo enriquece.
    if (config.zentralWidgetEnabled) {
      try {
        const observedAt = new Date().toISOString();
        const widget = await fetchZentralWidgetSnapshot();
        parsed = mergeZentralWidgetAvailability(parsed, widget, observedAt);
        if (parsed._widgetMatchedSessions > 0) {
          source = `${source} + ${widget.source || 'Zentral widget'}`;
          console.log(`[ZENTRAL WIDGET] ${parsed._widgetMatchedSessions} sesiones con disponibilidad · ${parsed._widgetMovieCount || 0} películas`);
        } else if ((widget.movies || []).length) {
          console.log(`[ZENTRAL WIDGET] ${widget.movies.length} películas leídas · sin sesiones coincidentes para enriquecer`);
        }
      } catch (widgetError) {
        // Un fallo del widget nunca debe tumbar la cartelera de Kinetike.
        console.warn('[ZENTRAL WIDGET]', String(widgetError?.message || widgetError));
      }
    }

    // Guarda un histórico de cartelera antes de aplicar retenciones temporales.
    // Así podemos responder cuándo dejó de proyectarse una película ya retirada.
    await archiveCinemaSnapshot(parsed, new Date().toISOString());

    // No borres de memoria una sesión solo porque Kinetike haya cerrado la venta.
    // Esto permite seguir mostrando correctamente películas EN CURSO.
    parsed = preserveClosedAndRunningSessions(parsed, live);
    live = { ...parsed, updatedAt: new Date().toISOString(), stale: false, source, error: null };
    await saveCache();
  } catch (err) {
    live = { ...live, stale: true, error: String(err?.message || err) };
  }
  return live;
}

export function sessionsFor(movieKey) { return live.sessions.filter(s => s.movieKey === movieKey); }
export function movieByKey(key) { return live.movies.find(m => m.key === key) || null; }
export function findMovieInText(text='') {
  const normalize = value => String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&amp;/g, '&')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const input = normalize(text);
  if (!input) return null;

  const movies = [...live.movies].sort((a, b) => b.title.length - a.title.length);

  // Coincidencia completa: siempre tiene prioridad.
  const exact = movies.find(movie => {
    const title = normalize(movie.title);
    return title && (` ${input} `).includes(` ${title} `);
  });
  if (exact) return exact;

  // Alias naturales para conversación: "Resident" -> "Resident Evil",
  // "Coyote" -> "Coyote vs Acme", "plan perfecto" -> "Un plan perfecto".
  const stop = new Set(['el','la','los','las','un','una','unos','unas','de','del','en','y','e','vs','contra','the','a']);
  const candidates = [];

  for (const movie of movies) {
    const title = normalize(movie.title);
    const tokens = title.split(' ').filter(Boolean);
    const meaningful = tokens.filter(token => !stop.has(token));
    const aliases = new Set();

    if (meaningful.length >= 2) aliases.add(meaningful.join(' '));
    if (meaningful.length >= 2) aliases.add(`${meaningful[0]} ${meaningful[meaningful.length - 1]}`);
    if (meaningful[0]?.length >= 6) aliases.add(meaningful[0]);

    for (const alias of aliases) {
      if (!alias || !(` ${input} `).includes(` ${alias} `)) continue;
      candidates.push({ movie, alias });
    }
  }

  if (!candidates.length) {
    // Tolerancia a erratas: "dunne", "residen evl", "coyot".
    // Distancia de edición pequeña sobre tokens significativos y solo
    // si el mejor candidato es único (sin ambigüedad entre películas).
    const editDistance=(a,b)=>{
      if(Math.abs(a.length-b.length)>2) return 99;
      const dp=Array.from({length:a.length+1},(_,i)=>[i,...Array(b.length).fill(0)]);
      for(let j=0;j<=b.length;j++) dp[0][j]=j;
      for(let i=1;i<=a.length;i++) for(let j=1;j<=b.length;j++) {
        dp[i][j]=Math.min(dp[i-1][j]+1,dp[i][j-1]+1,dp[i-1][j-1]+(a[i-1]===b[j-1]?0:1));
      }
      return dp[a.length][b.length];
    };
    const inputTokens=input.split(' ').filter(token=>token.length>=4 && !stop.has(token));
    const fuzzy=[];
    for(const movie of movies) {
      const meaningful=normalize(movie.title).split(' ').filter(token=>token.length>=4 && !stop.has(token));
      let score=0;
      for(const token of meaningful) {
        const maxDistance=token.length>=8?2:1;
        const best=Math.min(...inputTokens.map(inputToken=>editDistance(token,inputToken)),99);
        if(best<=maxDistance) score+=token.length-best*2;
      }
      if(score>0) fuzzy.push({movie,score});
    }
    fuzzy.sort((a,b)=>b.score-a.score);
    if(fuzzy.length && (!fuzzy[1] || fuzzy[0].score>fuzzy[1].score)) return fuzzy[0].movie;
    return null;
  }

  // Un alias corto solo se acepta si identifica una película de forma única.
  candidates.sort((a, b) => b.alias.length - a.alias.length);
  const bestLength = candidates[0].alias.length;
  const best = candidates.filter(item => item.alias.length === bestLength);
  const uniqueMovieKeys = new Set(best.map(item => item.movie.key));

  return uniqueMovieKeys.size === 1 ? best[0].movie : null;
}
