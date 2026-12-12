import { config } from './config.js';
import { cinemaLive, refreshCinema, movieByKey } from './cinema.js';
import { getStore, mutate } from './store.js';
import { formatDateTime } from './utils.js';
import { NAMES } from './setup.js';
import { sendWhatsAppText, checkBirthdayWatches } from './whatsapp.js';

function sessionSig(session) {
  return `${session.startAt}|${session.room||''}`;
}

function snap(live) {
  const out={};
  for(const m of live.movies) {
    out[m.key]={
      title:m.title,
      sessions:live.sessions
        .filter(s=>s.movieKey===m.key)
        .map(s=>sessionSig(s))
        .sort()
    };
  }
  return out;
}

function parseSig(sig) {
  const [startAt,room='']=String(sig).split('|');
  return {startAt,room};
}

function normalizeStoredSig(sig) {
  const {startAt,room}=parseSig(sig);
  return `${startAt}|${room}`;
}

function futureMaterialChanges(oldSessions=[],curSessions=[],now=Date.now()) {
  oldSessions=oldSessions.map(normalizeStoredSig);
  curSessions=curSessions.map(normalizeStoredSig);
  const oldSet=new Set(oldSessions), curSet=new Set(curSessions);
  const cutoff=now + config.onlineSalesCutoffMinutes*60_000;
  const added=curSessions.filter(sig=>!oldSet.has(sig) && new Date(parseSig(sig).startAt).getTime()>now);
  // Una sesión que simplemente acaba o entra en la ventana de cierre NO es un cambio.
  // Solo consideramos retirada si todavía estaba claramente en el futuro.
  const removed=oldSessions.filter(sig=>!curSet.has(sig) && new Date(parseSig(sig).startAt).getTime()>cutoff);
  return {added,removed,material:added.length>0 || removed.length>0};
}

function changedText(title,changes) {
  const lines=[];
  if(changes.added.length) {
    lines.push('➕ **Nuevas sesiones**');
    lines.push(...changes.added.slice(0,6).map(sig=>{
      const s=parseSig(sig); return `• ${formatDateTime(s.startAt)}${s.room?` · Sala ${s.room}`:''}`;
    }));
  }
  if(changes.removed.length) {
    lines.push('➖ **Sesiones retiradas/cambiadas**');
    lines.push(...changes.removed.slice(0,4).map(sig=>{
      const s=parseSig(sig); return `• ${formatDateTime(s.startAt)}${s.room?` · Sala ${s.room}`:''}`;
    }));
  }
  return `🕒 Novedades de sesiones: **${title}**\n${lines.join('\n')}`;
}


function whatsappChangedText(title,changes) {
  const lines=[`🔔 *Novedades de ${title}*`];
  if(changes.added.length) {
    lines.push('', '➕ Nuevas sesiones');
    lines.push(...changes.added.slice(0,6).map(sig=>{
      const s=parseSig(sig); return `• ${formatDateTime(s.startAt)}${s.room?` · Sala ${s.room}`:''}`;
    }));
  }
  if(changes.removed.length) {
    lines.push('', '➖ Sesiones retiradas/cambiadas');
    lines.push(...changes.removed.slice(0,4).map(sig=>{
      const s=parseSig(sig); return `• ${formatDateTime(s.startAt)}${s.room?` · Sala ${s.room}`:''}`;
    }));
  }
  return lines.join('\n');
}

async function notifyWhatsAppFollowers(key,title,changes) {
  if(!config.whatsappEnabled || !config.whatsappFollowEnabled) return false;
  const store=getStore();
  const followers=store.whatsapp?.followers?.[key]||[];
  if(!followers.length) return false;
  const body=whatsappChangedText(title,changes);
  let sent=false;
  const now=Date.now();
  for(const phone of followers) {
    const contact=store.whatsapp?.contacts?.[phone]||{};
    const lastInbound=contact.lastInboundAt?new Date(contact.lastInboundAt).getTime():0;
    const inside24h=lastInbound && (now-lastInbound)<24*60*60*1000;
    if(inside24h) {
      const ok=await sendWhatsAppText(phone,body,{previewUrl:false}).then(()=>true).catch(()=>false);
      sent=sent||ok;
      continue;
    }
    // Fuera de la ventana de 24h no enviamos texto libre (Meta exige plantilla).
    // Lo guardamos y se entrega compactado cuando el cliente vuelva a escribir.
    await mutate(state=>{
      state.whatsapp||={processedMessageIds:[],contacts:{},followers:{}};
      state.whatsapp.contacts||={};
      state.whatsapp.contacts[phone]||={};
      state.whatsapp.contacts[phone].pendingAlerts||=[];
      state.whatsapp.contacts[phone].pendingAlerts.push({key,title,body,at:new Date().toISOString()});
      state.whatsapp.contacts[phone].pendingAlerts=state.whatsapp.contacts[phone].pendingAlerts.slice(-10);
    });
  }
  return sent;
}
export async function pollAndNotify(client) {
  const before=getStore().lastCinemaSnapshot||{};
  const live=await refreshCinema();
  if(live.stale) return {live,changed:false,notified:false};
  // Leads de cumpleaños: en cuanto Kinetike publica la fecha que esperaban,
  // se les propone película. No depende de que haya cambios para Discord.
  await checkBirthdayWatches().catch(error=>console.error('[BIRTHDAY WATCH]',error?.message||error));
  const after=snap(live), guild=client.guilds.cache.get(config.guildId);
  const changedSnapshot=JSON.stringify(before)!==JSON.stringify(after);
  if(!guild) return {live,changed:false,notified:false};

  // Primera ejecución / migración: guardamos la foto actual sin bombardear DMs.
  if(!Object.keys(before).length) {
    await mutate(s=>{s.lastCinemaSnapshot=after;});
    return {live,changed:changedSnapshot,notified:false};
  }

  let notified=false;
  for(const [key,cur] of Object.entries(after)) {
    const old=before[key];
    const isNew=!old;
    const changes=old ? futureMaterialChanges(old.sessions||[],cur.sessions||[]) : {added:cur.sessions||[],removed:[],material:true};
    const shouldNotify=(isNew&&config.notifyNewMovies) || (!isNew&&changes.material&&config.notifySessionChanges);
    if(!shouldNotify) continue;

    const followers=getStore().followers[key]||[];
    const m=movieByKey(key); if(!m) continue;
    const body=isNew
      ? `🎬 Nueva película detectada: **${m.title}**`
      : changedText(m.title,changes);

    for(const uid of followers) {
      const u=await client.users.fetch(uid).catch(()=>null);
      if(u) { await u.send(body).catch(()=>{}); notified=true; }
    }

    if(!isNew && changes.material) {
      const waNotified=await notifyWhatsAppFollowers(key,m.title,changes);
      notified=notified||waNotified;
    }

    // El canal general solo anuncia películas nuevas. Cambios de sesiones van
    // únicamente a quienes eligieron seguir esa película, evitando spam público.
    if(isNew) {
      const ch=guild.channels.cache.find(c=>c.name===NAMES.channels.alerts);
      const role=guild.roles.cache.find(r=>r.name==='Avisos de estrenos');
      if(ch?.isTextBased()) await ch.send(`${role?`<@&${role.id}> `:''}${body}`).catch(()=>{});
    }
  }

  await mutate(s=>{s.lastCinemaSnapshot=after;});
  return {live,changed:changedSnapshot,notified};
}
