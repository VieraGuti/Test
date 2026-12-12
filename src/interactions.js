import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder, MessageFlags, ModalBuilder, PermissionFlagsBits, TextInputBuilder, TextInputStyle } from 'discord.js';
import { config } from './config.js';
import { cinemaConfig, cinemaLive, movieByKey, sessionsFor, refreshCinema, posterAttachment } from './cinema.js';
import { mutate, getStore } from './store.js';
import { baseEmbed, pricesPanel, combosPanel, priceCategoryPanel, birthdaysPanel, ratingsPanel, movieSelect, movieDetailsPanel, carteleraPanel, simpleInfoPanel, reviewPanel } from './panels.js';
import { detectSpoiler } from './spoiler.js';
import { normalizeText, truncate } from './utils.js';
import { NAMES, SELF_ASSIGNABLE_ROLES } from './setup.js';
import { createTrailerRoom, trailerRoomReplyPayload } from './trailers.js';
import { nextTicketNumber, ticketLabel, fetchDiscordTranscriptMessages, writeTranscript, archiveTranscriptRecord, createTranscriptShare, transcriptShareUrl } from './transcripts.js';

async function ephemeral(interaction,payload) {
  const flags=(Number(payload?.flags)||0) | MessageFlags.Ephemeral;
  return interaction.reply({ allowedMentions: { parse: [] }, ...payload, flags });
}

async function moviePayload(movie,{recommendation=false}={}) {
  const sessions=sessionsFor(movie.key);
  const poster=await posterAttachment(movie);
  const payload=movieDetailsPanel(movie,sessions,{mediaUrl:poster?.url||movie.posterUrl,recommendation});
  if(poster?.attachment) {
    payload.files = [
      ...(payload.files || []),
      { attachment: poster.attachment, name: poster.name }
    ];
  }
  return payload;
}


function selfRoleNames() {
  return new Set(SELF_ASSIGNABLE_ROLES.map(item => item.name));
}

async function syncSelfRoles(interaction, selectedNames=[]) {
  const guild=interaction.guild;
  const member=interaction.member;
  if(!guild || !member?.roles) return ephemeral(interaction,{content:'No pude leer tus roles en este servidor.'});

  const allowed=selfRoleNames();
  const selected=[...new Set(selectedNames.filter(name=>allowed.has(name)))];
  const managedRoles=SELF_ASSIGNABLE_ROLES
    .map(item=>guild.roles.cache.find(role=>role.name===item.name))
    .filter(Boolean);

  const notEditable=managedRoles.filter(role=>!role.editable);
  if(notEditable.length) {
    return ephemeral(interaction,{content:`⚠️ No puedo gestionar ${notEditable.map(r=>`**${r.name}**`).join(', ')} porque mi rol de bot está por debajo en la jerarquía de Discord. Sube el rol del bot por encima de esos roles y vuelve a probar.`});
  }

  const current=new Set(managedRoles.filter(role=>member.roles.cache.has(role.id)).map(role=>role.name));
  const toAdd=managedRoles.filter(role=>selected.includes(role.name) && !current.has(role.name));
  const toRemove=managedRoles.filter(role=>!selected.includes(role.name) && current.has(role.name));

  try {
    if(toAdd.length) await member.roles.add(toAdd,'Autoselección de roles Zentral');
    if(toRemove.length) await member.roles.remove(toRemove,'Autoselección de roles Zentral');
  } catch(error) {
    console.error('[SELF ROLES]',error);
    return ephemeral(interaction,{content:'⚠️ No pude actualizar tus roles. Comprueba que el bot tenga **Gestionar roles** y que su rol esté por encima de los roles seleccionables.'});
  }

  const finalRoles=managedRoles.filter(role=>selected.includes(role.name));
  const summary=finalRoles.length ? finalRoles.map(role=>`<@&${role.id}>`).join(' · ') : 'ninguno';
  return ephemeral(interaction,{content:`✅ Roles actualizados. Ahora tienes: ${summary}`});
}

async function openTicket(interaction) {
  const guild=interaction.guild, user=interaction.user;
  const existingEntry=Object.entries(getStore().tickets||{}).find(([,ticket])=>ticket?.userId===user.id);
  if(existingEntry) {
    const existing=guild.channels.cache.get(existingEntry[0]);
    if(existing) return ephemeral(interaction,{content:`Ya tienes una consulta abierta: ${existing}`});
    await mutate(s=>{delete s.tickets[existingEntry[0]];});
  }

  const ticketNumber=await nextTicketNumber('discord');
  const staff=guild.roles.cache.find(r=>r.name===NAMES.staffRole);
  const parent=guild.channels.cache.find(c=>c.type===ChannelType.GuildCategory && c.name===NAMES.categories.help);
  const safeUser=normalizeText(user.globalName||user.username||'cliente').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,30)||'cliente';
  const ch=await guild.channels.create({
    name:`ticket-${String(ticketNumber).padStart(4,'0')}-${safeUser}`.slice(0,90), type:ChannelType.GuildText, parent:parent?.id,
    topic:`Ticket ${ticketLabel(ticketNumber)} · ${user.username} · Discord ${user.id}`,
    permissionOverwrites:[
      {id:guild.roles.everyone.id,deny:[PermissionFlagsBits.ViewChannel]},
      {id:user.id,allow:[PermissionFlagsBits.ViewChannel,PermissionFlagsBits.SendMessages,PermissionFlagsBits.ReadMessageHistory]},
      ...(staff?[{id:staff.id,allow:[PermissionFlagsBits.ViewChannel,PermissionFlagsBits.SendMessages,PermissionFlagsBits.ManageMessages,PermissionFlagsBits.ReadMessageHistory]}]:[])
    ]
  });
  const openedAt=new Date().toISOString();
  await mutate(s=>{s.tickets[ch.id]={userId:user.id,ticketNumber,openedAt};});
  await ch.send({content:`🎟️ **Ticket ${ticketLabel(ticketNumber)}**

Hola <@${user.id}>. Cuéntanos qué necesitas. El personal podrá responder aquí.

Cuando se cierre, recibirás por DM un **enlace privado al transcript** para abrirlo como una página web en móvil u ordenador.`,components:[new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('ticket:close').setLabel('Cerrar consulta').setStyle(ButtonStyle.Secondary))]});
  return ephemeral(interaction,{content:`✅ Consulta ${ticketLabel(ticketNumber)} creada: ${ch}`});
}

async function closeDiscordTicket(interaction,ticket) {
  const channel=interaction.channel;
  const ticketNumber=ticket?.ticketNumber||await nextTicketNumber('discord');
  const closedAt=new Date().toISOString();
  const customer=await interaction.client.users.fetch(ticket.userId).catch(()=>null);
  const messages=await fetchDiscordTranscriptMessages(channel,ticket.userId);
  const handledBy=interaction.user?.globalName||interaction.user?.username||'Zentral Staff';
  const transcript=await writeTranscript({
    ticketNumber,
    source:'Discord',
    customerName:customer?.globalName||customer?.username||'Usuario Discord',
    customerId:ticket.userId,
    openedAt:ticket.openedAt,
    closedAt,
    handledBy,
    messages
  });

  const share=await createTranscriptShare({
    ticketNumber,
    source:'discord',
    filePath:transcript.filePath,
    filename:transcript.filename
  });
  const publicUrl=transcriptShareUrl(share.token);

  let dmSent=false;
  if(customer) {
    if(publicUrl) {
      dmSent=await customer.send({
        content:`✅ Tu ticket ${ticketLabel(ticketNumber)} de **Cines Zentral Center** ha finalizado. Pulsa el botón para abrir el transcript completo en Safari/Chrome o en tu navegador habitual.`,
        components:[new ActionRowBuilder().addComponents(
          new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('🌐 Abrir transcript').setURL(publicUrl)
        )]
      }).then(()=>true).catch(()=>false);
    } else {
      dmSent=await customer.send({
        content:`✅ Tu ticket ${ticketLabel(ticketNumber)} ha finalizado. No hay una URL pública disponible ahora mismo, así que te adjunto el HTML como copia de seguridad.`,
        files:[{attachment:transcript.filePath,name:`Zentral_Ticket_${String(ticketNumber).padStart(4,'0')}.html`}]
      }).then(()=>true).catch(()=>false);
    }
  }

  const log=interaction.guild.channels.cache.find(c=>c.name===NAMES.channels.ticketlog && c.isTextBased());
  if(log) {
    await log.send({
      allowedMentions: { parse: [] },
      content:`🗂️ **Ticket ${ticketLabel(ticketNumber)} cerrado** · Discord
👤 ${customer?`<@${customer.id}>`:`${ticket.userId}`}
👨‍💼 Cerrado por: <@${interaction.user.id}>
📨 Transcript por DM: ${dmSent?'sí':'no (DM cerrado o error)'}${publicUrl?`\n🌐 ${publicUrl}`:''}`,
      files:[{attachment:transcript.filePath,name:transcript.filename}]
    }).catch(()=>{});
  }

  await archiveTranscriptRecord({
    source:'discord',ticketNumber,userId:ticket.userId,openedAt:ticket.openedAt,closedAt,filePath:transcript.filePath,closedBy:interaction.user.id,dmSent,shareToken:share.token,publicUrl
  });
  await mutate(s=>{delete s.tickets[channel.id];});
  await channel.send(`✅ Ticket ${ticketLabel(ticketNumber)} cerrado. ${dmSent?'El transcript se ha enviado por DM al usuario.':'No pude enviar el DM; el transcript quedó archivado para el personal.'}`).catch(()=>{});
  setTimeout(()=>channel.delete('Ticket cerrado y transcript generado').catch(()=>{}),5000).unref?.();
  return {ticketNumber,dmSent};
}

function recommendationFor(userId) {
  const live=cinemaLive(), ratings=getStore().ratings;
  const rated=[];
  for(const [key,byUser] of Object.entries(ratings)) if(byUser?.[userId]) rated.push({key,stars:byUser[userId].stars});
  const likedGenres=new Map();
  for(const r of rated.filter(x=>x.stars>=4)) {
    const m=movieByKey(r.key); for(const g of (m?.genres||[])) likedGenres.set(g,(likedGenres.get(g)||0)+1);
  }
  const seen=new Set(rated.map(x=>x.key));
  let candidates=live.movies.filter(m=>!seen.has(m.key));
  candidates=candidates.map(m=>({m,score:(m.genres||[]).reduce((n,g)=>n+(likedGenres.get(g)||0),0)})).sort((a,b)=>b.score-a.score||a.m.title.localeCompare(b.m.title));
  return candidates[0]?.m || live.movies.find(m=>!seen.has(m.key)) || live.movies[0] || null;
}

async function keepRatingsPanelLast(channel) {
  if(!channel?.isTextBased()) return;
  const fetched=await channel.messages.fetch({limit:100}).catch(()=>null);
  if(fetched) {
    for(const message of fetched.values()) {
      if(message.author?.id!==channel.client.user?.id) continue;
      let blob='';
      try { blob=JSON.stringify((message.components||[]).map(c=>typeof c.toJSON==='function'?c.toJSON():c)); } catch {}
      if(blob.includes('rating:start') || blob.toLowerCase().includes('valora películas') || blob.toLowerCase().includes('valora peliculas')) {
        await message.delete().catch(()=>{});
      }
    }
  }
  const sent=await channel.send(ratingsPanel());
  await mutate(state=>{
    state.panelMessageIds||={};
    state.panelMessageIds['[ZENTRAL_PANEL:RATINGS]']=sent.id;
  });
}

export async function handleInteraction(interaction) {
  if (interaction.isButton()) {
    const id=interaction.customId;
    if(id==='roles:clear') return syncSelfRoles(interaction,[]);
    if(id==='info:precios') return ephemeral(interaction,pricesPanel());
    if(id==='info:combos') return ephemeral(interaction,priceCategoryPanel('combos'));
    if(id.startsWith('prices:')) return ephemeral(interaction,priceCategoryPanel(id.slice('prices:'.length)));
    if(id==='info:cumples') return ephemeral(interaction,birthdaysPanel());
    if(id==='info:parking') return ephemeral(interaction,simpleInfoPanel('🚗 Parking',`## 3 horas gratis con tu entrada de cine\n\n🎟️ **Al entrar al parking**, guarda el ticket que te entregue la máquina.\n\n🎬 **Antes de salir**, pide en **taquilla/caja del cine** el papel de validación del parking.\n\n🅿️ **En el cajero del parking:**\n1. Introduce primero el ticket del parking.\n2. Después utiliza la validación que te dieron en el cine.\n3. Se descontarán **3 horas gratis**.\n\nSi has estado más de 3 horas, solo tendrás que pagar el tiempo restante.\n\n📍 **Entrada del parking**\nC. Noelia Afonso Cabrera · 38660 Playa de las Américas`,[new ButtonBuilder().setLabel('Cómo llegar al parking').setEmoji('🚗').setStyle(ButtonStyle.Link).setURL('https://www.google.com/maps?sca_esv=da73097367ba1bf8&rlz=1C1GCEA_enES1125ES1125&sxsrf=APpeQnvpiSMtsPWjD-g5InC05I9bhm4gLQ:1789939689788&si=APenkKmVGdgpMPDQZoEWS8RIAhsqXAKlNLP0B8DNkkiU9KPI0RnjLEw2Tp8F7dunTh0Nh1JsqrOjxF_3lcdllyLLD7AOij_IeuzGM_TG3NTbE6A1pLaH4EvdJRYxGlMhYMmaUhlUcXw0&biw=1745&bih=859&dpr=1.1&um=1&ie=UTF-8&fb=1&gl=es&sa=X&geocode=Kb83sQd8l2oMMXGJS5Wt15Yr&daddr=C.+Noelia+Afonso+Cabrera,+38660+Playa+de+las+Am%C3%A9ricas,+Santa+Cruz+de+Tenerife')]));
    if(id==='info:ubicacion') return ephemeral(interaction,simpleInfoPanel('📍 Cines Zentral Center',`## Playa de las Américas\n\n🎬 **Cines Zentral Center**\n📍 Avda. Antonio Domínguez, 5\n38660 Playa de las Américas · Arona · Tenerife\n\n🅿️ **3 horas de parking gratis** con tu entrada de cine.`,[new ButtonBuilder().setLabel('Web oficial').setEmoji('🌐').setStyle(ButtonStyle.Link).setURL(cinemaConfig().business.website),new ButtonBuilder().setLabel('Ver cartelera').setEmoji('🎞️').setStyle(ButtonStyle.Secondary).setCustomId('info:cartelera')]));
    if(id==='info:entradas') return ephemeral(interaction,simpleInfoPanel('🎟️ Entradas','Elige una película en **Cartelera** para abrir sus horarios. Cuando Kinetike expone el enlace de esa sesión, el botón de la hora va directo a esa compra.',[new ButtonBuilder().setCustomId('info:cartelera').setLabel('Ver cartelera').setEmoji('🎞️').setStyle(ButtonStyle.Secondary),new ButtonBuilder().setLabel('Venta online').setEmoji('🎟️').setStyle(ButtonStyle.Link).setURL(config.kinetikeUrl)]));
    if(id==='info:cartelera') {
      if(!cinemaLive().movies.length) return ephemeral(interaction,{content:'⚠️ Ahora mismo no tengo una cartelera verificada. No voy a inventar horarios.'});
      return ephemeral(interaction,await carteleraPanel());
    }
    if(id==='ticket:open') return openTicket(interaction);
    if(id==='ticket:close') {
      const t=getStore().tickets[interaction.channelId];
      if(!t) return ephemeral(interaction,{content:'No puedo cerrar este canal como ticket.'});
      const isOwner=t.userId===interaction.user.id;
      const canManage=interaction.member.permissions.has(PermissionFlagsBits.ManageChannels) || interaction.member.roles?.cache?.some?.(r=>r.name===NAMES.staffRole);
      if(!isOwner && !canManage) return ephemeral(interaction,{content:'No tienes permiso para cerrar este ticket.'});
      await interaction.deferReply({flags:MessageFlags.Ephemeral}).catch(()=>{});
      try {
        const result=await closeDiscordTicket(interaction,t);
        return interaction.editReply({content:`✅ Ticket ${ticketLabel(result.ticketNumber)} cerrado y transcript generado.`}).catch(()=>{});
      } catch(error) {
        console.error('[TICKET TRANSCRIPT]',error);
        return interaction.editReply({content:'⚠️ No pude generar el transcript. El ticket sigue abierto para no perder la conversación.'}).catch(()=>{});
      }
    }
    if(id==='follow:start') {
      const row=movieSelect('movie:follow','Película a seguir / dejar de seguir');
      if(!row) return ephemeral(interaction,{content:'No hay cartelera verificada disponible.'});
      return ephemeral(interaction,{content:'Elige una película:',components:[row]});
    }
    if(id==='rating:start') {
      const row=movieSelect('movie:rate','Película a valorar');
      if(!row) return ephemeral(interaction,{content:'No hay cartelera verificada disponible.'});
      return ephemeral(interaction,{content:'Elige una película:',components:[row]});
    }
    if(id==='recommend:me') {
      const m=recommendationFor(interaction.user.id);
      if(!m) return ephemeral(interaction,{content:'No hay cartelera verificada disponible.'});
      return ephemeral(interaction,await moviePayload(m,{recommendation:true}));
    }
    if(id.startsWith('movietrailer:')) {
      const key=id.slice('movietrailer:'.length), m=movieByKey(key);
      if(!m) return ephemeral(interaction,{content:'Película no encontrada.'});
      await interaction.deferReply({flags:MessageFlags.Ephemeral});
      try {
        const room=await createTrailerRoom(interaction,m);
        return interaction.editReply(trailerRoomReplyPayload(room));
      } catch(error) {
        console.error('[TRAILER ROOM]',error);
        return interaction.editReply({content:`⚠️ No pude crear la sala de tráiler: ${error?.message || error}`});
      }
    }
    if(id.startsWith('moviefollow:')) {
      const key=id.slice('moviefollow:'.length), m=movieByKey(key);
      if(!m) return ephemeral(interaction,{content:'Película no encontrada.'});
      let following=false;
      await mutate(st=>{st.followers[key]||=[]; const a=st.followers[key]; const i=a.indexOf(interaction.user.id); if(i>=0){a.splice(i,1);following=false;}else{a.push(interaction.user.id);following=true;}});
      return ephemeral(interaction,{content:following?`🔔 Sigues **${m.title}**. Te avisaré por DM cuando haya una novedad real en sus próximas sesiones.`:`🔕 Has dejado de seguir **${m.title}**.`});
    }
    if(id.startsWith('movierate:')) {
      const key=id.slice('movierate:'.length), m=movieByKey(key);
      if(!m) return ephemeral(interaction,{content:'Película no encontrada.'});
      const row=new ActionRowBuilder().addComponents(...[1,2,3,4,5].map(n=>new ButtonBuilder().setCustomId(`rate:${key}:${n}`).setLabel(`${n} ⭐`).setStyle(ButtonStyle.Secondary)));
      return ephemeral(interaction,{content:`¿Qué nota le das a **${m.title}**?`,components:[row]});
    }
    if(id.startsWith('rate:')) {
      const [,key,starsStr]=id.split(':'); const stars=Number(starsStr), m=movieByKey(key);
      if(!m||stars<1||stars>5) return ephemeral(interaction,{content:'Valoración no válida.'});
      await mutate(s=>{s.ratings[key]||={}; s.ratings[key][interaction.user.id]={...(s.ratings[key][interaction.user.id]||{}),stars,at:new Date().toISOString()};});
      const reviewBtn=new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`review:${key}`).setLabel('Escribir reseña sin spoilers').setStyle(ButtonStyle.Secondary));
      return ephemeral(interaction,{content:`⭐ Has dado **${stars}/5** a **${m.title}**.`,components:[reviewBtn]});
    }
    if(id.startsWith('review:')) {
      const key=id.slice(7), m=movieByKey(key); if(!m) return ephemeral(interaction,{content:'Película no encontrada.'});
      const modal=new ModalBuilder().setCustomId(`reviewmodal:${key}`).setTitle(truncate(`Reseña · ${m.title}`,45));
      const input=new TextInputBuilder().setCustomId('text').setLabel('Reseña breve y SIN spoilers').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(600);
      modal.addComponents(new ActionRowBuilder().addComponents(input)); return interaction.showModal(modal);
    }
    if(id==='admin:refresh') {
      if(!interaction.member.permissions.has(PermissionFlagsBits.ManageGuild)) return ephemeral(interaction,{content:'Solo administración.'});
      await interaction.deferReply({flags:MessageFlags.Ephemeral}); const live=await refreshCinema();
      return interaction.editReply(live.stale?`⚠️ No se pudo refrescar: ${live.error}`:`✅ Cartelera refrescada: ${live.movies.length} películas, ${live.sessions.length} sesiones. Fuente: ${live.source}.`);
    }
  }
  if (interaction.isStringSelectMenu()) {
    if(interaction.customId==='roles:select') return syncSelfRoles(interaction,interaction.values);
    const key=interaction.values[0], m=movieByKey(key);
    if(!m) return ephemeral(interaction,{content:'Esa película ya no está disponible en la cartelera actual.'});
    if(interaction.customId==='movie:details') {
      return ephemeral(interaction,await moviePayload(m));
    }
    if(interaction.customId==='movie:follow') {
      let following=false;
      await mutate(s=>{s.followers[key]||=[]; const a=s.followers[key]; const i=a.indexOf(interaction.user.id); if(i>=0){a.splice(i,1);following=false;}else{a.push(interaction.user.id);following=true;}});
      return ephemeral(interaction,{content:following?`🔔 Sigues **${m.title}**. Te avisaré por DM cuando haya una novedad real en sus próximas sesiones.`:`🔕 Has dejado de seguir **${m.title}**.`});
    }
    if(interaction.customId==='movie:rate') {
      const row=new ActionRowBuilder().addComponents(...[1,2,3,4,5].map(n=>new ButtonBuilder().setCustomId(`rate:${key}:${n}`).setLabel(`${n} ⭐`).setStyle(ButtonStyle.Secondary)));
      return ephemeral(interaction,{content:`¿Qué nota le das a **${m.title}**?`,components:[row]});
    }
  }
  if (interaction.isModalSubmit() && interaction.customId.startsWith('reviewmodal:')) {
    const key=interaction.customId.slice('reviewmodal:'.length), m=movieByKey(key), text=interaction.fields.getTextInputValue('text');
    if(!m) return ephemeral(interaction,{content:'Película no encontrada.'});
    const result=detectSpoiler({content:text,movieMention:true,recentMovieContext:true});
    if(result.isSpoiler) return ephemeral(interaction,{content:'🚫 Esa reseña parece contener un spoiler. No se ha publicado. Prueba a contar si te gustó, el ritmo, actuaciones o género sin revelar hechos de la trama.'});
    await mutate(s=>{s.ratings[key]||={}; s.ratings[key][interaction.user.id]={...(s.ratings[key][interaction.user.id]||{}),review:text,reviewAt:new Date().toISOString()};});
    const ch=interaction.guild.channels.cache.find(c=>c.name===NAMES.channels.ratings);
    if(ch?.isTextBased()) {
      await ch.send(reviewPanel(m, text, interaction.user.username));
      await keepRatingsPanelLast(ch);
    }
    return ephemeral(interaction,{content:'✅ Reseña publicada. El panel de valoración se mantiene abajo del todo.'});
  }
}
