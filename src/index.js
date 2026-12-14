import { Client, GatewayIntentBits, Partials, PermissionFlagsBits, MessageFlags } from 'discord.js';
import { config, validateConfig } from './config.js';
import { loadStore, getStore, mutate } from './store.js';
import { loadCinemaConfig, refreshCinema } from './cinema.js';
import { loadBlockedWords, moderateMessage } from './moderation.js';
import { ensureServerStructure, NAMES } from './setup.js';
import {
  mainInfoPanel,
  ratingsPanel,
  recsPanel,
  alertsPanel,
  rolesPanel,
  rulesPanel,
  pricesPanel,
  birthdaysPanel,
  carteleraPanel,
  liveNowPanel,
  simpleInfoPanel
} from './panels.js';
import { handleInteraction } from './interactions.js';
import { pollAndNotify } from './notifier.js';
import { handleTrailerVoiceState, restoreTrailerRooms } from './trailers.js';
import { startWhatsAppServer, stopWhatsAppServer, attachWhatsAppDiscordClient, handleWhatsAppDiscordMessage, handleWhatsAppDiscordInteraction } from './whatsapp.js';
import { startWhatsAppQuickTunnel, stopWhatsAppQuickTunnel } from './whatsapp-tunnel.js';
import { safeMessageReply } from './discord-safe.js';
import { formatKnowledgeGaps } from './gaps.js';

validateConfig();
await loadStore();
await loadCinemaConfig();
await loadBlockedWords();

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildVoiceStates
  ],
  partials: [Partials.Channel, Partials.Message]
});
attachWhatsAppDiscordClient(client);

function normalizePanelText(value = '') {
  return String(value)
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function panelMessageBlob(message) {
  const parts = [];

  if (message?.content) parts.push(message.content);

  for (const embed of message?.embeds || []) {
    if (embed?.title) parts.push(embed.title);
    if (embed?.description) parts.push(embed.description);
    if (embed?.footer?.text) parts.push(embed.footer.text);

    for (const field of embed?.fields || []) {
      if (field?.name) parts.push(field.name);
      if (field?.value) parts.push(field.value);
    }
  }

  try {
    const componentJson = (message?.components || []).map(component =>
      typeof component?.toJSON === 'function'
        ? component.toJSON()
        : component
    );

    parts.push(JSON.stringify(componentJson));
  } catch {}

  return normalizePanelText(parts.join(' '));
}

function messageMatchesPanel(message, signatures = []) {
  if (!message || message.author?.id !== client.user?.id) return false;

  const blob = panelMessageBlob(message);

  return signatures
    .map(normalizePanelText)
    .filter(Boolean)
    .some(signature => blob.includes(signature));
}

/**
 * Mantiene EXACTAMENTE un panel administrado por el bot.
 *
 * - Busca por ID guardado en data/state.json.
 * - Si el ID se perdió, busca el panel por el texto de Components V2.
 * - Elimina duplicados antiguos.
 * - Intenta editar el panel existente en vez de mandar otro.
 * - Si es un mensaje legacy que no admite Components V2, lo reemplaza una sola vez.
 *
 * Así reiniciar el bot no vuelve a llenar el canal de paneles repetidos.
 */
async function replacePanel(channel, payload, marker, signatures = []) {
  if (!channel?.isTextBased()) return null;

  const allSignatures = [...new Set([marker, ...signatures].filter(Boolean))];

  let saved = null;
  const savedId = getStore().panelMessageIds?.[marker];

  if (savedId) {
    saved = await channel.messages.fetch(savedId).catch(() => null);

    if (saved && !messageMatchesPanel(saved, allSignatures)) {
      saved = null;
    }
  }

  const fetched = await channel.messages.fetch({ limit: 100 }).catch(() => null);

  const matches = fetched
    ? [...fetched.values()].filter(message =>
        messageMatchesPanel(message, allSignatures)
      )
    : [];

  let keeper = saved || matches[0] || null;

  // Elimina paneles repetidos anteriores, dejando únicamente el que vamos a conservar.
  for (const message of matches) {
    if (keeper && message.id === keeper.id) continue;
    await message.delete().catch(() => {});
  }

  if (keeper) {
    try {
      // Un mensaje Components V2 actual se puede actualizar en el mismo sitio.
      // Esto mantiene el mismo ID y evita un mensaje nuevo en cada reinicio.
      const edited = await keeper.edit({
        ...payload,
        attachments: []
      });

      await mutate(state => {
        state.panelMessageIds ||= {};
        state.panelMessageIds[marker] = edited.id;
      });

      return edited;
    } catch (error) {
      console.warn(
        `[PANEL] No pude editar ${marker}; se reemplazará una sola vez:`,
        error?.message || error
      );

      await keeper.delete().catch(() => {});
      keeper = null;
    }
  }

  const sent = await channel.send(payload);

  await mutate(state => {
    state.panelMessageIds ||= {};
    state.panelMessageIds[marker] = sent.id;
  });

  return sent;
}

async function setupGuild(guild) {
  const { channels } = await ensureServerStructure(guild);

  await replacePanel(
    channels.rules,
    rulesPanel(),
    '[ZENTRAL_PANEL:NORMAS]',
    ['Normas rápidas']
  );

  await replacePanel(
    channels.info,
    mainInfoPanel(),
    '[ZENTRAL_PANEL:INFO]',
    ['Cines Zentral Center', 'Tu cine desde Discord']
  );

  await replacePanel(
    channels.prices,
    pricesPanel(),
    '[ZENTRAL_PANEL:PRECIOS]',
    ['💶 Precios', 'Elige una categoría', 'Precios de entradas']
  );

  // Limpia el antiguo panel separado de Combos si todavía existe.
  const oldComboMessages=await channels.prices.messages.fetch({limit:100}).catch(()=>null);
  if(oldComboMessages) {
    for(const message of oldComboMessages.values()) {
      if(message.author?.id!==client.user?.id) continue;
      const blob=panelMessageBlob(message);
      if(blob.includes('combos') && !blob.includes('prices:combos') && !blob.includes('elige una categoria')) {
        await message.delete().catch(()=>{});
      }
    }
  }

  await replacePanel(
    channels.birthdays,
    birthdaysPanel(),
    '[ZENTRAL_PANEL:CUMPLES]',
    ['Cumpleaños en Zentral', 'Cumpleaños']
  );

  await replacePanel(
    channels.ratings,
    ratingsPanel(),
    '[ZENTRAL_PANEL:RATINGS]',
    ['Valora películas']
  );

  await replacePanel(
    channels.recs,
    recsPanel(),
    '[ZENTRAL_PANEL:RECS]',
    ['Qué veo hoy', 'Recomiéndame algo']
  );

  await replacePanel(
    channels.alerts,
    alertsPanel(),
    '[ZENTRAL_PANEL:ALERTS]',
    ['Sigue una película', 'Gestionar avisos']
  );

  await replacePanel(
    channels.showtimes,
    await carteleraPanel(),
    '[ZENTRAL_PANEL:CARTELERA]',
    ['Cartelera de Zentral', 'Cartelera actual', 'Cartelera y sesiones']
  );

  await replacePanel(
    channels.live,
    liveNowPanel(),
    '[ZENTRAL_PANEL:EN_DIRECTO]',
    ['Zentral Center · EN DIRECTO', 'Sala 1']
  );

  await replacePanel(
    channels.consult,
    mainInfoPanel(),
    '[ZENTRAL_PANEL:CONSULTAS]',
    ['Cines Zentral Center', 'Tu cine desde Discord']
  );

  await replacePanel(
    channels.welcome,
    simpleInfoPanel(
      '👋 Bienvenido a Cines Zentral Center',
      'Aquí puedes consultar **cartelera con pósters**, sesiones, compra directa, precios, combos, cumpleaños, valoraciones y avisos. El único chat abierto al público es **#cine-charla**.'
    ),
    '[ZENTRAL_PANEL:WELCOME]',
    ['Bienvenido a Cines Zentral Center']
  );


  await replacePanel(
    channels.welcome,
    rolesPanel(),
    '[ZENTRAL_PANEL:ROLES]',
    ['Elige tus roles', 'Personaliza los avisos', 'roles:select']
  );
}

async function refreshLivePanel(guild) {
  const channel=guild.channels.cache.find(item=>item.name===NAMES.channels.live);
  if(!channel?.isTextBased()) return;
  const marker='[ZENTRAL_PANEL:EN_DIRECTO]';
  const savedId=getStore().panelMessageIds?.[marker];
  if(savedId) {
    const message=await channel.messages.fetch(savedId).catch(()=>null);
    if(message) {
      try { await message.edit({...liveNowPanel(),attachments:[]}); return; } catch {}
    }
  }
  await replacePanel(channel,liveNowPanel(),marker,['Zentral Center · EN DIRECTO','Sala 1']);
}

client.once('clientReady', async () => {
  try {
    console.log(`[ZENTRAL] Conectado como ${client.user.tag}`);

    const guild = client.guilds.cache.get(config.guildId);

    if (!guild) {
      throw new Error(`No encuentro el servidor GUILD_ID=${config.guildId}`);
    }

    await refreshCinema().catch(error =>
      console.error('[CINEMA REFRESH]', error)
    );

    if (config.autoSetup) {
      await setupGuild(guild);
    }

    await restoreTrailerRooms(client).catch(error=>console.error('[TRAILER RESTORE]',error));

    await refreshLivePanel(guild).catch(error=>console.error('[LIVE PANEL]',error));
    setInterval(() => {
      refreshLivePanel(guild).catch(error=>console.error('[LIVE PANEL]',error));
    }, config.livePanelRefreshSeconds * 1000).unref();

    const firstPoll = await pollAndNotify(client).catch(error => {
      console.error('[CINEMA]', error);
      return null;
    });

    if (firstPoll?.changed) {
      const channel = guild.channels.cache.find(
        item => item.name === NAMES.channels.showtimes
      );

      if (channel) {
        await replacePanel(
          channel,
          await carteleraPanel(),
          '[ZENTRAL_PANEL:CARTELERA]',
          ['Cartelera de Zentral', 'Cartelera actual', 'Cartelera y sesiones']
        );
      }
    }

    setInterval(async () => {
      const result = await pollAndNotify(client).catch(error => {
        console.error('[CINEMA]', error);
        return null;
      });

      if (result?.changed) {
        const channel = guild.channels.cache.find(
          item => item.name === NAMES.channels.showtimes
        );

        if (channel) {
          await replacePanel(
            channel,
            await carteleraPanel(),
            '[ZENTRAL_PANEL:CARTELERA]',
            ['Cartelera de Zentral', 'Cartelera actual', 'Cartelera y sesiones']
          );
        }
      }
    }, Math.max(2, config.cinemaRefreshMinutes) * 60_000).unref();
  } catch (error) {
    console.error('[STARTUP]', error);
  }
});

client.on('voiceStateUpdate', (oldState,newState) => {
  handleTrailerVoiceState(oldState,newState).catch(error=>console.error('[TRAILER VOICE]',error));
});

client.on('interactionCreate', interaction => {
  handleWhatsAppDiscordInteraction(interaction).then(handled => {
    if (handled) return;
    return handleInteraction(interaction);
  }).catch(async error => {
    console.error('[INTERACTION]', error);

    if (!interaction.isRepliable()) return;

    const response = {
      content: 'Ha ocurrido un error procesando esto.',
      flags: MessageFlags.Ephemeral
    };

    if (interaction.replied || interaction.deferred) {
      await interaction.followUp(response).catch(() => {});
    } else {
      await interaction.reply(response).catch(() => {});
    }
  });
});

client.on('messageCreate', async message => {
  if (await handleWhatsAppDiscordMessage(message).catch(error => { console.error('[WHATSAPP HANDOFF MESSAGE]', error); return false; })) return;
  if (await moderateMessage(message).catch(error => { console.error('[MODERATION]', error); return false; })) return;
  if (message.author.bot || !message.guild) return;

  if (
    message.content === '!setup' &&
    message.member.permissions.has(PermissionFlagsBits.ManageGuild)
  ) {
    await setupGuild(message.guild);

    await safeMessageReply(
      message,
      '✅ Paneles revisados y duplicados limpiados. Reiniciar el bot ya no crea otro panel.'
    );
  }

  if (
    message.content === '!refresh' &&
    message.member.permissions.has(PermissionFlagsBits.ManageGuild)
  ) {
    const cinema = await refreshCinema();

    if (!cinema.stale) {
      const channel = message.guild.channels.cache.find(
        item => item.name === NAMES.channels.showtimes
      );

      if (channel) {
        await replacePanel(
          channel,
          await carteleraPanel(),
          '[ZENTRAL_PANEL:CARTELERA]',
          ['Cartelera de Zentral', 'Cartelera actual', 'Cartelera y sesiones']
        );
      }
      await refreshLivePanel(message.guild);
    }

    await safeMessageReply(
      message,
      cinema.stale
        ? `⚠️ ${cinema.error}`
        : `✅ ${cinema.movies.length} películas / ${cinema.sessions.length} sesiones. Fuente: **${cinema.source}**. Cartelera visual actualizada.`
    );
  }

  if (
    message.content === '!gaps' &&
    message.member.permissions.has(PermissionFlagsBits.ManageGuild)
  ) {
    await safeMessageReply(message, formatKnowledgeGaps(getStore().whatsapp?.knowledgeGaps||[], 15));
  }
  if (
    ['!gaps clear', '!gaps limpiar', '!gaps borrar'].includes(message.content.trim().toLowerCase()) &&
    message.member.permissions.has(PermissionFlagsBits.ManageGuild)
  ) {
    const before=(getStore().whatsapp?.knowledgeGaps||[]);
    const total=before.reduce((sum,item)=>sum+Number(item.count||1),0);
    await mutate(state=>{ state.whatsapp ||= {}; state.whatsapp.knowledgeGaps=[]; });
    await safeMessageReply(message, `🧹 **Knowledge Gaps limpiados**: ${total} consultas en ${before.length} grupos eliminadas. A partir de ahora solo se registrarán consultas nuevas sin resolver.`);
  }
  if (
    ['!cumples', '!cumpleaños', '!leads'].includes(message.content) &&
    message.member.permissions.has(PermissionFlagsBits.ManageGuild)
  ) {
    const watches=(getStore().whatsapp?.birthdayWatches||[])
      .filter(watch=>watch.status==='waiting')
      .sort((a,b)=>String(a.dateKey).localeCompare(String(b.dateKey)));
    if(!watches.length) {
      await safeMessageReply(message, '🎂 No hay leads de cumpleaños esperando cartelera ahora mismo.');
    } else {
      const lines=watches.slice(0,15).map((watch,index)=>{
        const bits=[
          `**${watch.dateKey}**`,
          watch.children?`${watch.children} niños`:'',
          watch.adults?`${watch.adults} adultos`:'',
          watch.pack?`opción ${watch.pack}`:'',
          watch.movieTitle?`quiere: ${watch.movieTitle}`:'sin peli (se le propondrán infantiles)',
          `${watch.name||'sin nombre'} · +${String(watch.phone||'').replace(/\D/g,'')}`
        ].filter(Boolean);
        return `${index+1}. ${bits.join(' · ')}`;
      });
      await safeMessageReply(message, `🎂 **Leads de cumpleaños esperando cartelera (${watches.length})**\n\n${lines.join('\n')}\n\nEl bot les escribirá en cuanto Kinetike publique su fecha.`);
    }
  }
  if (
    message.content === '!brain' &&
    message.member.permissions.has(PermissionFlagsBits.ManageGuild)
  ) {
    const wa=getStore().whatsapp||{};
    const a=wa.analytics||{};
    const contacts=Object.values(wa.contacts||{});
    const active=contacts.filter(contact=>['waiting','active'].includes(contact?.handoff?.status)).length;
    const topIntents=Object.entries(a.intents||{}).sort((x,y)=>Number(y[1])-Number(x[1])).slice(0,8);
    const gaps=(wa.knowledgeGaps||[]).reduce((sum,item)=>sum+Number(item.count||1),0);
    const lines=[
      `💬 Turnos analizados: **${a.totalTurns||0}**`,
      `👤 Handoffs creados: **${a.handoffs||0}** · activos ahora: **${active}**`,
      `⚠️ Baja confianza: **${a.lowConfidence||0}**`,
      `🚨 Consultas urgentes: **${a.urgent||0}**`,
      `😠 Tono molesto detectado: **${a.upset||0}**`,
      `🧩 Preguntas sin cubrir registradas: **${gaps}**`,
      `🎂 Leads de cumpleaños esperando cartelera: **${(wa.birthdayWatches||[]).filter(watch=>watch.status==='waiting').length}**`,
      topIntents.length?`\n**Intenciones más frecuentes**\n${topIntents.map(([intent,count])=>`• ${intent}: ${count}`).join('\n')}`:''
    ].filter(Boolean);
    await safeMessageReply(message, `🧠 **Zentral Brain · diagnóstico**\n\n${lines.join('\n')}`);
  }

});

client.on('error', error => console.error('[DISCORD]', error));
process.on('unhandledRejection', error => console.error('[UNHANDLED]', error));

// WhatsApp funciona como otro adaptador sobre la misma cartelera/precios.
// Primero levantamos el servidor local y después, si está activado, el Quick Tunnel.
(async () => {
  try {
    await startWhatsAppServer();
    await startWhatsAppQuickTunnel();
  } catch (error) {
    console.error('[WHATSAPP START]', error);
  }
})();

async function shutdown(signal) {
  console.log(`[ZENTRAL] ${signal} · cerrando servicios…`);
  await stopWhatsAppQuickTunnel().catch(() => {});
  await stopWhatsAppServer().catch(() => {});
  client.destroy();
  process.exit(0);
}
process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));

client.login(config.token).catch(error =>
  console.error('[LOGIN]', error)
);
