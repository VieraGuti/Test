import fs from 'node:fs/promises';
import path from 'node:path';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  PermissionFlagsBits
} from 'discord.js';
import { config, ROOT } from './config.js';
import { getStore, mutate } from './store.js';
import { NAMES } from './setup.js';

const CACHE_FILE = path.join(ROOT, 'data', 'trailer-cache.json');
const roomDeleteTimers = new Map();
const roomEmptyTimers = new Map();
const roomStartTimers = new Map();
let trailerCache = null;

function slug(value='') {
  return String(value)
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu,'')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g,'-')
    .replace(/^-+|-+$/g,'')
    .slice(0,70) || 'pelicula';
}

function textFromRuns(value) {
  if (!value) return '';
  if (typeof value.simpleText === 'string') return value.simpleText;
  if (Array.isArray(value.runs)) return value.runs.map(r=>r?.text||'').join('');
  return '';
}

function secondsFromLength(value='') {
  const parts=String(value).trim().split(':').map(Number);
  if(!parts.length || parts.some(n=>!Number.isFinite(n))) return null;
  let total=0;
  for(const n of parts) total=total*60+n;
  return total>0 ? total : null;
}

function normalize(value='') {
  return String(value)
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu,'')
    .toLowerCase()
    .replace(/&amp;/g,'&')
    .replace(/[^a-z0-9]+/g,' ')
    .replace(/\s+/g,' ')
    .trim();
}

function extractBalancedJson(html, marker) {
  const markerIndex=html.indexOf(marker);
  if(markerIndex<0) return null;
  const start=html.indexOf('{',markerIndex+marker.length);
  if(start<0) return null;
  let depth=0;
  let inString=false;
  let escaped=false;
  for(let i=start;i<html.length;i++) {
    const ch=html[i];
    if(inString) {
      if(escaped) { escaped=false; continue; }
      if(ch==='\\') { escaped=true; continue; }
      if(ch==='"') inString=false;
      continue;
    }
    if(ch==='"') { inString=true; continue; }
    if(ch==='{') depth++;
    else if(ch==='}') {
      depth--;
      if(depth===0) {
        try { return JSON.parse(html.slice(start,i+1)); }
        catch { return null; }
      }
    }
  }
  return null;
}

function findInitialData(html) {
  for(const marker of ['var ytInitialData =','ytInitialData =','window["ytInitialData"] =','window[\'ytInitialData\'] =']) {
    const data=extractBalancedJson(html,marker);
    if(data) return data;
  }
  return null;
}

function collectVideoRenderers(node,out=[]) {
  if(!node || typeof node!=='object') return out;
  if(node.videoRenderer && typeof node.videoRenderer==='object') out.push(node.videoRenderer);
  if(Array.isArray(node)) {
    for(const item of node) collectVideoRenderers(item,out);
  } else {
    for(const value of Object.values(node)) collectVideoRenderers(value,out);
  }
  return out;
}

export function parseYouTubeSearchHtml(html='') {
  const data=findInitialData(String(html));
  if(!data) return [];
  const videos=collectVideoRenderers(data);
  return videos.map(v=>{
    const title=textFromRuns(v.title);
    const channel=textFromRuns(v.ownerText || v.longBylineText || v.shortBylineText);
    const lengthText=textFromRuns(v.lengthText);
    const badges=[...(v.ownerBadges||[]),...(v.badges||[])];
    const verified=badges.some(b=>/verified/i.test(JSON.stringify(b)));
    return {
      videoId:v.videoId || null,
      title,
      channel,
      durationSeconds:secondsFromLength(lengthText),
      verified,
      url:v.videoId ? `https://www.youtube.com/watch?v=${v.videoId}` : null
    };
  }).filter(v=>v.videoId && v.title);
}

const TRUSTED_CHANNEL_HINTS = [
  'warner bros', 'sony pictures', 'universal pictures', 'paramount pictures',
  '20th century studios', 'walt disney studios', 'disney españa', 'disney espana',
  'netflix españa', 'netflix espana', 'prime video españa', 'prime video espana',
  'a contracorriente films', 'deaplaneta', 'diamond films', 'vertice 360',
  'eone films', 'ketchup entertainment', 'one media',
  'beta fiction spain', 'warner bros espana', 'warner bros españa',
  'sony pictures espana', 'sony pictures españa', 'universal pictures espana',
  'universal pictures españa', 'paramount pictures spain', 'paramount pictures espana',
  'paramount pictures españa', '20th century studios espana', '20th century studios españa'
];

export function scoreTrailerCandidate(movieTitle,candidate) {
  const movie=normalize(movieTitle);
  const title=normalize(candidate?.title);
  const channel=normalize(candidate?.channel);
  if(!movie || !title) return -999;

  let score=0;
  const movieWords=movie.split(' ').filter(x=>x.length>2);
  const matched=movieWords.filter(w=>title.includes(w)).length;
  score += Math.round((matched/Math.max(1,movieWords.length))*45);
  if(title.includes(movie)) score+=30;
  if(/\b(trailer|avance)\b/.test(title)) score+=25;
  if(/\b(oficial|official)\b/.test(title)) score+=24;

  // Zentral está en España: priorizamos de forma fuerte tráiler doblado al castellano.
  // "Español subtitulado" no cuenta como castellano y se penaliza.
  if(/\bcastellano\b/.test(title)) score+=55;
  if(/\bespanol\b/.test(title)) score+=28;
  if(/\bespana\b/.test(title)) score+=22;
  if(/\b(doblado|doblaje)\b/.test(title)) score+=24;
  if(/\b(spanish)\b/.test(title)) score+=6;

  if(candidate?.verified) score+=8;
  if(TRUSTED_CHANNEL_HINTS.some(h=>channel.includes(h) || title.includes(h))) score+=18;
  if(candidate?.durationSeconds && candidate.durationSeconds>=45 && candidate.durationSeconds<=360) score+=6;

  if(/reaction|reaccion|review|critica|explicado|ending|final explicado|fan made|fanmade|concept trailer|fake trailer/.test(title)) score-=100;
  if(/\b(subtitulado|subtitulos|sub espanol|sub español)\b/.test(title)) score-=75;
  if(/\b(latino|latam|latinoamerica|latinoamericano)\b/.test(title)) score-=65;
  if(/\b(english|ingles)\b/.test(title)) score-=60;
  if(/teaser/.test(title)) score-=8;

  if(config.trailerRequireCastellano && !/\b(castellano|espanol|espana|doblado|doblaje)\b/.test(title)) {
    score-=45;
  }

  return score;
}

async function loadTrailerCache() {
  if(trailerCache) return trailerCache;
  try {
    trailerCache=JSON.parse(await fs.readFile(CACHE_FILE,'utf8'));
  } catch {
    trailerCache={};
  }
  return trailerCache;
}

async function saveTrailerCache() {
  if(!trailerCache) return;
  await fs.writeFile(CACHE_FILE,JSON.stringify(trailerCache,null,2),'utf8').catch(()=>{});
}

async function searchYouTube(query) {
  const url=`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
  const response=await fetch(url,{
    headers:{
      'user-agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/153 Safari/537.36',
      'accept-language':'es-ES,es;q=0.9,en;q=0.7'
    },
    signal:AbortSignal.timeout(12000)
  });
  if(!response.ok) throw new Error(`YouTube HTTP ${response.status}`);
  return parseYouTubeSearchHtml(await response.text());
}

export async function resolveTrailer(movie) {
  if(!movie) return null;
  const searchableTitle=String(movie.title || '').replace(/\s+/g,' ').trim();
  // Nunca conviertas un alt roto como "-" en una búsqueda de YouTube.
  if(!searchableTitle || /^[-–—_.·•:;]+$/.test(searchableTitle) || /^pel[ií]cula(?:\s+\d+)?$/i.test(searchableTitle)) return null;

  const cache=await loadTrailerCache();
  const cached=cache[movie.key] || cache[movie.id];

  // V2.7.2: ignoramos cachés antiguos sin idioma para no seguir sirviendo
  // el tráiler inglés que pudo haberse guardado en versiones anteriores.
  if(cached?.url && cached?.language===config.trailerLanguage) return cached;

  if(!config.trailerSearchEnabled) {
    return movie.trailerUrl ? {
      url:movie.trailerUrl,
      title:`Tráiler · ${movie.title}`,
      channel:null,
      durationSeconds:null,
      confidence:'feed',
      language:null
    } : null;
  }

  // No hacemos fallback a "official trailer" en inglés: para el cine
  // preferimos devolver una búsqueda en castellano antes que enseñar otro idioma.
  const queries=[
    `${movie.title} tráiler oficial castellano`,
    `${movie.title} trailer oficial español España`,
    `${movie.title} tráiler español doblado`,
    `${movie.title} castellano trailer oficial`
  ];

  let best=null;
  for(const query of queries) {
    try {
      const results=await searchYouTube(query);
      for(const result of results.slice(0,18)) {
        const score=scoreTrailerCandidate(movie.title,result);
        if(!best || score>best.score) best={...result,score,query};
      }
      if(best?.score>=110) break;
    } catch(error) {
      console.warn('[TRAILER SEARCH]',error?.message || error);
    }
  }

  if(best && best.score>=75) {
    const resolved={
      url:best.url,
      title:best.title,
      channel:best.channel,
      durationSeconds:best.durationSeconds,
      confidence:best.score>=110?'high':'medium',
      language:config.trailerLanguage,
      resolvedAt:new Date().toISOString()
    };
    cache[movie.key]=resolved;
    if(movie.id) cache[movie.id]=resolved;
    await saveTrailerCache();
    return resolved;
  }

  return {
    url:`https://www.youtube.com/results?search_query=${encodeURIComponent(`${movie.title} tráiler oficial castellano`)}`,
    title:`Buscar tráiler oficial en castellano · ${movie.title}`,
    channel:'YouTube',
    durationSeconds:null,
    confidence:'search',
    language:config.trailerLanguage
  };
}

function clearTimer(map,id) {
  const timer=map.get(id);
  if(timer) clearTimeout(timer);
  map.delete(id);
}

async function removeRoomRecord(channelId) {
  await mutate(state=>{
    state.trailerRooms ||= {};
    delete state.trailerRooms[channelId];
  }).catch(()=>{});
}

async function deleteTrailerRoom(client,channelId,reason='Sala de tráiler finalizada') {
  clearTimer(roomDeleteTimers,channelId);
  clearTimer(roomEmptyTimers,channelId);
  clearTimer(roomStartTimers,channelId);
  const channel=client.channels.cache.get(channelId) || await client.channels.fetch(channelId).catch(()=>null);
  if(channel) await channel.delete(reason).catch(()=>{});
  await removeRoomRecord(channelId);
}

function scheduleRoomDelete(client,channelId,delayMs,reason) {
  clearTimer(roomDeleteTimers,channelId);
  const timer=setTimeout(()=>{
    deleteTrailerRoom(client,channelId,reason).catch(error=>console.error('[TRAILER DELETE]',error));
  },Math.max(1000,delayMs));
  timer.unref?.();
  roomDeleteTimers.set(channelId,timer);
}

function scheduleEmptyDelete(client,channelId,delayMs,reason) {
  clearTimer(roomEmptyTimers,channelId);
  const timer=setTimeout(()=>{
    deleteTrailerRoom(client,channelId,reason).catch(error=>console.error('[TRAILER EMPTY]',error));
  },Math.max(1000,delayMs));
  timer.unref?.();
  roomEmptyTimers.set(channelId,timer);
}

function humansInVoiceChannel(channel) {
  if(!channel?.members) return 0;
  return [...channel.members.values()].filter(member=>!member.user?.bot).length;
}

export async function createTrailerRoom(interaction,movie) {
  if(!config.trailerRoomsEnabled) throw new Error('Las salas de tráiler están desactivadas.');
  const guild=interaction.guild;
  if(!guild) throw new Error('Solo disponible dentro del servidor.');

  const rooms=getStore().trailerRooms || {};
  const existingEntry=Object.entries(rooms).find(([,room])=>room.ownerId===interaction.user.id);
  if(existingEntry) {
    const [channelId]=existingEntry;
    const existing=guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(()=>null);
    if(existing) {
      const invite=await existing.createInvite({maxAge:config.trailerRoomInviteMaxAgeSeconds,maxUses:1,unique:true,reason:'Reabrir sala temporal de tráiler'}).catch(()=>null);
      return {channel:existing,invite,trailer:existingEntry[1].trailer || null,reused:true};
    }
    await removeRoomRecord(channelId);
  }

  const activeForUser=Object.values(getStore().trailerRooms||{}).filter(room=>room.ownerId===interaction.user.id).length;
  if(activeForUser>=config.trailerRoomMaxPerUser) throw new Error('Ya tienes una sala de tráiler activa.');

  const trailer=await resolveTrailer(movie);
  if(!trailer?.url) throw new Error('No pude localizar un tráiler para esta película.');

  const parent=guild.channels.cache.find(c=>c.type===ChannelType.GuildCategory && c.name===NAMES.categories.cinema);
  const staff=guild.roles.cache.find(r=>r.name===NAMES.staffRole);
  const me=guild.members.me;
  const baseName=`trailer-${slug(movie.title)}`;
  let name=baseName;
  if(guild.channels.cache.some(c=>c.name===name)) name=`${baseName}-${String(interaction.user.id).slice(-4)}`.slice(0,95);

  const permissionOverwrites=[
    {
      id:guild.roles.everyone.id,
      deny:[PermissionFlagsBits.ViewChannel,PermissionFlagsBits.Connect]
    },
    {
      id:interaction.user.id,
      allow:[
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.Connect,
        PermissionFlagsBits.Speak,
        PermissionFlagsBits.Stream,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory
      ]
    },
    ...(staff?[{
      id:staff.id,
      allow:[PermissionFlagsBits.ViewChannel,PermissionFlagsBits.Connect,PermissionFlagsBits.Speak,PermissionFlagsBits.SendMessages,PermissionFlagsBits.ReadMessageHistory]
    }]:[]),
    ...(me?[{
      id:me.id,
      allow:[PermissionFlagsBits.ViewChannel,PermissionFlagsBits.ManageChannels,PermissionFlagsBits.CreateInstantInvite,PermissionFlagsBits.SendMessages,PermissionFlagsBits.ReadMessageHistory]
    }]:[])
  ];

  const channel=await guild.channels.create({
    name,
    type:ChannelType.GuildVoice,
    parent:parent?.id,
    userLimit:config.trailerRoomUserLimit,
    permissionOverwrites,
    reason:`Sala temporal de tráiler para ${movie.title}`
  });

  const invite=await channel.createInvite({
    maxAge:config.trailerRoomInviteMaxAgeSeconds,
    maxUses:1,
    unique:true,
    reason:`Tráiler de ${movie.title}`
  });

  await mutate(state=>{
    state.trailerRooms ||= {};
    state.trailerRooms[channel.id]={
      ownerId:interaction.user.id,
      movieKey:movie.key,
      movieTitle:movie.title,
      createdAt:new Date().toISOString(),
      startedAt:null,
      sentAt:null,
      trailer,
      inviteUrl:invite.url
    };
  });

  scheduleRoomDelete(
    interaction.client,
    channel.id,
    config.trailerRoomMaxLifetimeMinutes*60_000,
    'Sala de tráiler caducada'
  );

  return {channel,invite,trailer,reused:false};
}

async function postTrailerAfterJoin(client,channelId,memberId) {
  const room=getStore().trailerRooms?.[channelId];
  if(!room || room.sentAt) return;
  const channel=client.channels.cache.get(channelId) || await client.channels.fetch(channelId).catch(()=>null);
  if(!channel || channel.type!==ChannelType.GuildVoice) return;
  const member=channel.members?.get(memberId);
  if(!member) return;

  const trailer=room.trailer;
  if(typeof channel.send==='function') {
    const exact=trailer?.confidence!=='search';
    const title=exact ? '🎬 Tráiler listo' : '🔎 Tráiler en YouTube';
    const description=exact
      ? `**${room.movieTitle}**\n\n🇪🇸 Tráiler priorizado en **castellano**.\n▶️ El reproductor aparece debajo. Discord no permite que un bot pulse Play por ti, pero el vídeo queda preparado aquí para verlo juntos.`
      : `**${room.movieTitle}**\n\nNo pude verificar automáticamente un vídeo concreto en castellano con suficiente confianza, así que te dejo la búsqueda del tráiler oficial en castellano en YouTube.`;
    await channel.send({
      content:`<@${memberId}>\n## ${title}\n${description}\n${trailer.url}`,
      allowedMentions:{users:[memberId]}
    }).catch(error=>console.warn('[TRAILER SEND]',error?.message || error));
  }

  const sentAt=new Date().toISOString();
  await mutate(state=>{
    if(state.trailerRooms?.[channelId]) state.trailerRooms[channelId].sentAt=sentAt;
  });

  const duration=Number(trailer?.durationSeconds) || config.trailerDefaultDurationSeconds;
  scheduleRoomDelete(
    client,
    channelId,
    (duration+config.trailerRoomEndGraceSeconds)*1000,
    'Tráiler finalizado'
  );
}

export async function handleTrailerVoiceState(oldState,newState) {
  const client=newState.client || oldState.client || newState.guild?.client || oldState.guild?.client;
  const oldId=oldState.channelId;
  const newId=newState.channelId;

  if(newId && getStore().trailerRooms?.[newId] && !newState.member?.user?.bot) {
    clearTimer(roomEmptyTimers,newId);
    const room=getStore().trailerRooms[newId];
    if(!room.startedAt) {
      await mutate(state=>{
        if(state.trailerRooms?.[newId]) state.trailerRooms[newId].startedAt=new Date().toISOString();
      });
    }
    if(!room.sentAt && !roomStartTimers.has(newId)) {
      const timer=setTimeout(()=>{
        roomStartTimers.delete(newId);
        postTrailerAfterJoin(client,newId,newState.id).catch(error=>console.error('[TRAILER START]',error));
      },config.trailerAutostartDelaySeconds*1000);
      timer.unref?.();
      roomStartTimers.set(newId,timer);
    }
  }

  if(oldId && oldId!==newId && getStore().trailerRooms?.[oldId]) {
    const channel=oldState.channel || client.channels.cache.get(oldId);
    if(channel && humansInVoiceChannel(channel)===0) {
      scheduleEmptyDelete(
        client,
        oldId,
        config.trailerRoomEmptyDeleteSeconds*1000,
        'Sala de tráiler vacía'
      );
    }
  }
}

export async function restoreTrailerRooms(client) {
  const rooms={...(getStore().trailerRooms||{})};
  const now=Date.now();
  for(const [channelId,room] of Object.entries(rooms)) {
    const channel=client.channels.cache.get(channelId) || await client.channels.fetch(channelId).catch(()=>null);
    if(!channel) {
      await removeRoomRecord(channelId);
      continue;
    }
    const created=new Date(room.createdAt||0).getTime();
    const max=config.trailerRoomMaxLifetimeMinutes*60_000;
    const remaining=Math.max(1000,max-(now-created));
    if(!Number.isFinite(created) || now-created>=max) {
      await deleteTrailerRoom(client,channelId,'Limpieza de sala temporal antigua');
      continue;
    }
    scheduleRoomDelete(client,channelId,remaining,'Sala de tráiler caducada');
  }
}

export function trailerRoomReplyPayload({channel,invite,trailer,reused=false}) {
  const label=reused?'Volver a la sala':'Entrar a ver el tráiler';
  const rows=[new ActionRowBuilder().addComponents(
    new ButtonBuilder().setLabel(label).setEmoji('🎬').setStyle(ButtonStyle.Link).setURL(invite?.url || `https://discord.com/channels/${channel.guildId}/${channel.id}`),
    new ButtonBuilder().setLabel('Abrir YouTube').setEmoji('▶️').setStyle(ButtonStyle.Link).setURL(trailer.url)
  )];
  return {
    content:`🎬 **Sala temporal creada para ${getStore().trailerRooms?.[channel.id]?.movieTitle || 'el tráiler'}**\n\nEntra al canal de voz. **3 segundos después de entrar**, el bot publicará el tráiler en el chat del propio canal. Cuando termine o quede vacío, la sala se elimina automáticamente.`,
    components:rows
  };
}
