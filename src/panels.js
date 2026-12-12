import path from 'node:path';
import { existsSync } from 'node:fs';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  EmbedBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  SectionBuilder,
  SeparatorBuilder,
  StringSelectMenuBuilder,
  TextDisplayBuilder,
  ThumbnailBuilder
} from 'discord.js';
import { cinemaConfig, cinemaLive, posterAttachment } from './cinema.js';
import { visibleSessionStates } from './session-display.js';
import { config, ROOT } from './config.js';
import { getStore, mutate } from './store.js';
import { money, formatDateTime, truncate } from './utils.js';
import { SELF_ASSIGNABLE_ROLES } from './setup.js';

const BRAND = 0x355A9D;
const BRAND_LOGO_NAME = 'zentral-logo.png';
const BRAND_LOGO_PATH = path.join(ROOT, 'assets', BRAND_LOGO_NAME);
const BRAND_LOGO_URL = `attachment://${BRAND_LOGO_NAME}`;

const td = content => new TextDisplayBuilder().setContent(content);
const divider = () => new SeparatorBuilder().setDivider(true);
const ACCENTS = {
  brand: BRAND,
  gold: 0xF5B301,
  purple: 0x7C5CFC,
  teal: 0x0FA3A3,
  pink: 0xE85D9E,
  red: 0xD64545,
  green: 0x2FA84F
};
const container = (accent = ACCENTS.brand) => new ContainerBuilder().setAccentColor(accent);

const brandedHeader = (title, subtitle = '') => {
  const section = new SectionBuilder()
    .addTextDisplayComponents(
      td(`# ${title}${subtitle ? `\n${subtitle}` : ''}`)
    );

  // Si el PNG local existe, se usa como thumbnail.
  // Si falta, el panel sigue funcionando sin romperse.
  if (existsSync(BRAND_LOGO_PATH)) {
    section.setThumbnailAccessory(
      new ThumbnailBuilder()
        .setURL(BRAND_LOGO_URL)
        .setDescription('Cines Zentral Center')
    );
  }

  return section;
};

function componentUsesBrandLogo(component) {
  if (!existsSync(BRAND_LOGO_PATH)) return false;

  try {
    const json = typeof component?.toJSON === 'function'
      ? component.toJSON()
      : component;

    return JSON.stringify(json).includes(BRAND_LOGO_URL);
  } catch {
    return false;
  }
}

export function v2Payload(component, extra={}) {
  const extraFiles = Array.isArray(extra.files) ? extra.files : [];
  const files = componentUsesBrandLogo(component)
    ? [{ attachment: BRAND_LOGO_PATH, name: BRAND_LOGO_NAME }, ...extraFiles]
    : extraFiles;

  const payload = {
    ...extra,
    components: [component],
    flags: MessageFlags.IsComponentsV2,
    // Los paneles nunca deben pingar a nadie, aunque un título de
    // película o una reseña contenga una mención.
    allowedMentions: { parse: [] }
  };

  // No mandamos `files: []` porque Discord no lo necesita.
  if (files.length) payload.files = files;

  return payload;
}

// Se mantiene para logs/reseñas y cualquier mensaje clásico que todavía convenga mostrar como embed.
export function baseEmbed(title, description='') {
  const embed = new EmbedBuilder()
    .setColor(BRAND)
    .setAuthor({ name: 'Cines Zentral Center' })
    .setTitle(title)
    .setTimestamp()
    .setFooter({ text: 'Cines Zentral Center · Información verificada' });

  if (typeof description === 'string' && description.trim().length > 0) {
    embed.setDescription(description);
  }

  return embed;
}

export function mainInfoPanel() {
  const c = container()
    .addSectionComponents(
      brandedHeader(
        '🎬 Cines Zentral Center',
        'Tu cine desde Discord, sin menús raros ni comandos que memorizar.'
      )
    )
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(
      td('Consulta **cartelera y sesiones**, compra entradas, mira precios y combos, cumpleaños, parking o abre una consulta privada con el personal.')
    )
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('info:cartelera').setLabel('Cartelera').setEmoji('🎞️').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('info:entradas').setLabel('Entradas').setEmoji('🎟️').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('info:precios').setLabel('Precios').setEmoji('💶').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('info:combos').setLabel('Combos').setEmoji('🍿').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('info:cumples').setLabel('Cumpleaños').setEmoji('🎂').setStyle(ButtonStyle.Secondary)
      ),
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('info:parking').setLabel('Parking').setEmoji('🚗').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('info:ubicacion').setLabel('Ubicación').setEmoji('📍').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('ticket:open').setLabel('Hablar con personal').setEmoji('🆘').setStyle(ButtonStyle.Success)
      )
    );

  return v2Payload(c);
}

export function ratingsPanel() {
  const c = container(ACCENTS.gold)
    .addSectionComponents(
      brandedHeader(
        '⭐ Valora películas',
        'Puntúa lo que hayas visto y deja una reseña corta **sin spoilers**.'
      )
    )
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(td('Tus valoraciones ayudan a la comunidad y también mejoran tus recomendaciones.'))
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('rating:start').setLabel('Valorar película').setEmoji('⭐').setStyle(ButtonStyle.Primary)
      )
    );

  return v2Payload(c);
}

export function recsPanel() {
  const c = container(ACCENTS.purple)
    .addSectionComponents(
      brandedHeader(
        '🎯 ¿Qué veo hoy?',
        'Recomendaciones usando la cartelera actual y tus preferencias.'
      )
    )
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(td('El bot cruza tus valoraciones y géneros favoritos **sin contarte la trama ni spoilers**.'))
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('recommend:me').setLabel('Recomiéndame algo').setEmoji('🍿').setStyle(ButtonStyle.Primary)
      )
    );

  return v2Payload(c);
}

export function alertsPanel() {
  const c = container(ACCENTS.teal)
    .addSectionComponents(
      brandedHeader(
        '🔔 Sigue una película',
        'Te avisamos solo cuando haya una novedad real en sus próximas sesiones.'
      )
    )
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(td('Elige las películas que te interesan y recibirás los avisos directamente por Discord.'))
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('follow:start').setLabel('Gestionar avisos').setEmoji('🔔').setStyle(ButtonStyle.Primary)
      )
    );

  return v2Payload(c);
}


export function rolesPanel() {
  const roleMenu = new StringSelectMenuBuilder()
    .setCustomId('roles:select')
    .setPlaceholder('Elige uno o varios roles')
    .setMinValues(1)
    .setMaxValues(SELF_ASSIGNABLE_ROLES.length)
    .addOptions(
      SELF_ASSIGNABLE_ROLES.map(item => ({
        label: item.label,
        value: item.name,
        description: truncate(item.description, 90),
        emoji: item.emoji
      }))
    );

  const c = container()
    .addSectionComponents(
      brandedHeader(
        '🎭 Elige tus roles',
        'Personaliza los avisos y los temas de cine que te interesan.'
      )
    )
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(
      td('Selecciona **todos los roles que quieras conservar**. Puedes volver a usar el menú cuando quieras para cambiarlos. Estos roles no dan permisos especiales.')
    )
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(roleMenu),
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('roles:clear')
          .setLabel('Quitar mis roles')
          .setEmoji('🧹')
          .setStyle(ButtonStyle.Secondary)
      )
    );

  return v2Payload(c);
}

export function simpleInfoPanel(title, body, buttons=[]) {
  const c = container()
    .addSectionComponents(brandedHeader(title))
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(td(body));

  if (buttons.length) {
    c.addActionRowComponents(
      new ActionRowBuilder().addComponents(...buttons.slice(0, 5))
    );
  }

  return v2Payload(c);
}

export function rulesPanel() {
  const c = container(ACCENTS.red)
    .addSectionComponents(
      brandedHeader(
        '📜 Normas rápidas',
        'Una comunidad cómoda para hablar de cine sin fastidiar la experiencia a nadie.'
      )
    )
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(
      td('• Nada de spoilers, aunque uses `||spoiler||`.\n• No enlaces en canales públicos.\n• No spam, menciones masivas ni insultos graves.\n• Habla de cine sin fastidiar la película a los demás.\n\nEl filtro de spoilers tiene en cuenta **el contexto de la conversación**, no solo palabras sueltas.')
    );

  return v2Payload(c);
}

const PRICE_CATEGORY_META = {
  tickets: { title:'🎟️ Entradas', key:'prices' },
  combos: { title:'🍿 Combos', key:'combos' },
  popcorn: { title:'🍿 Cotufas / Palomitas', key:'popcorn' },
  fountain: { title:'🥤 Refrescos de grifo', key:'fountain' },
  drinks: { title:'🧃 Bebidas / Latas', key:'drinks' },
  chocolates: { title:'🍫 Chocolates', key:'chocolates' },
  snacks: { title:'🥔 Papas / Snacks', key:'snacks' },
  candy: { title:'🍬 Chuches / Caramelos', key:'candy' }
};

export function pricesPanel() {
  const c=container(ACCENTS.gold)
    .addSectionComponents(brandedHeader('💶 Precios','Elige una categoría para consultar productos y precios.'))
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(td('Entradas, combos, cotufas, refrescos, bebidas, chocolates, snacks y chuches en un solo panel.'))
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('prices:tickets').setLabel('Entradas').setEmoji('🎟️').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('prices:combos').setLabel('Combos').setEmoji('🍿').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('prices:popcorn').setLabel('Cotufas').setEmoji('🍿').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('prices:fountain').setLabel('Refrescos').setEmoji('🥤').setStyle(ButtonStyle.Secondary)
      ),
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('prices:drinks').setLabel('Bebidas / latas').setEmoji('🧃').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('prices:chocolates').setLabel('Chocolates').setEmoji('🍫').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('prices:snacks').setLabel('Papas / snacks').setEmoji('🥔').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('prices:candy').setLabel('Chuches').setEmoji('🍬').setStyle(ButtonStyle.Secondary)
      )
    );
  return v2Payload(c);
}

function priceLines(items=[]) {
  return items.map(item=>`**${item.label}** — ${money(item.price)}`).join('\n');
}

export function priceCategoryPanel(category) {
  const cfg=cinemaConfig();
  const meta=PRICE_CATEGORY_META[category];
  if(!meta) return simpleInfoPanel('💶 Precios','Categoría no encontrada.');

  let body='';
  if(category==='tickets') {
    body=(cfg?.prices||[]).map(p=>`**${p.label}** — ${money(p.price)}${p.note?` · _${p.note}_`:''}`).join('\n');
  } else if(category==='combos') {
    body=(cfg?.combos||[]).map(x=>{
      const items=(x.items||[]).map(i=>`• ${i}`).join('\n');
      const options=(x.drinkOptions||[]).length ? `\n  ↳ Grifo: ${(x.drinkOptions||[]).join(' · ')}` : '';
      return `### ${x.name} · ${money(x.price)}\n${items}${options}${x.note?`\n_${x.note}_`:''}`;
    }).join('\n\n');
  } else {
    const products=cfg?.products||{};
    body=priceLines(products[category]||[]);
    if(category==='fountain' && (products.fountainOptions||[]).length) {
      body += `\n\n**Sabores de grifo:** ${(products.fountainOptions||[]).join(' · ')}`;
    }
  }

  const c=container()
    .addSectionComponents(brandedHeader(meta.title))
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(td(body || 'Precios no disponibles temporalmente.'));

  if(category==='tickets') {
    c.addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('info:cartelera').setLabel('Ver sesiones').setEmoji('🎞️').setStyle(ButtonStyle.Secondary)
    ));
  }
  return v2Payload(c);
}

// Compatibilidad: quien llame a combosPanel() recibe la categoría de combos.
export function combosPanel() { return priceCategoryPanel('combos'); }

export function birthdaysPanel() {
  const cfg=cinemaConfig();
  const packs=(cfg?.birthdays||[]).map(x=>`### ${x.name} · ${money(x.pricePerChild)} / niño\n${(x.items||[]).map(i=>`• ${i}`).join('\n')}`).join('\n\n');
  const note=cfg?.birthdayNote ? `\n\n_${cfg.birthdayNote}_` : '';
  const c=container(ACCENTS.pink)
    .addSectionComponents(brandedHeader('🎂 Cumpleaños en Zentral'))
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(td((packs + note).trim() || 'Información de cumpleaños no disponible temporalmente.'))
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('ticket:open').setLabel('Consultar disponibilidad').setEmoji('💬').setStyle(ButtonStyle.Success)
    ));
  return v2Payload(c);
}

// Compatibilidad con partes del bot que aún esperan un EmbedBuilder clásico.
export function pricesEmbed() {
  const c=cinemaConfig();
  const text=(c?.prices||[]).map(p=>`**${p.label}: ${money(p.price)}**${p.note?` · ${p.note}`:''}`).join('\n');
  return baseEmbed('💶 Entradas', text || 'Precios no disponibles temporalmente.');
}
export function combosEmbed() {
  const c=cinemaConfig();
  const text=(c?.combos||[]).map(x=>`**${x.name} · ${money(x.price)}**\n${(x.items||[]).join(' · ')}${x.note?`\n_${x.note}_`:''}`).join('\n\n');
  return baseEmbed('🍿 Combos', text || 'Combos no disponibles temporalmente.');
}
export function birthdaysEmbed() {
  const c=cinemaConfig();
  const packs=(c?.birthdays||[]).map(x=>`**${x.name} · ${money(x.pricePerChild)} / niño**\n${(x.items||[]).join(' · ')}`).join('\n\n');
  const note=c?.birthdayNote ? `\n\n_${c.birthdayNote}_` : '';
  return baseEmbed('🎂 Cumpleaños', (packs + note).trim() || 'Información de cumpleaños no disponible temporalmente.');
}

export function movieSelect(customId, placeholder='Elige una película') {
  const live=cinemaLive();
  if (!live.movies.length) return null;
  const menu=new StringSelectMenuBuilder().setCustomId(customId).setPlaceholder(placeholder)
    .addOptions(live.movies.slice(0,25).map(m=>({
      label:truncate(m.title,90),
      value:m.key,
      description:truncate([m.duration,m.ageRating,(m.genres||[]).join(', ')].filter(Boolean).join(' · ')||'Ver sesiones',90)
    })));
  return new ActionRowBuilder().addComponents(menu);
}


let officialStatusCache = {
  at: 0,
  ok: false,
  upcomingKeys: new Set()
};

function normalizeMovieTitle(value = '') {
  return String(value)
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/&amp;/g, '&')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function officialUpcomingKeys(movies) {
  const maxAge = 15 * 60 * 1000;

  if (Date.now() - officialStatusCache.at < maxAge) {
    return officialStatusCache;
  }

  try {
    const url = new URL(
      '/portfolio-category/proximo-estreno/',
      config.website || 'https://cinezentralcenter.com/'
    );

    const response = await fetch(url, {
      headers: {
        'user-agent': 'ZentralCommunityBot/2.6',
        'accept-language': 'es-ES,es;q=0.9'
      },
      signal: AbortSignal.timeout(12000)
    });

    if (!response.ok) {
      throw new Error(`Web oficial HTTP ${response.status}`);
    }

    const html = await response.text();
    const pageText = normalizeMovieTitle(
      html.replace(/<script[\s\S]*?<\/script>/gi, ' ')
          .replace(/<style[\s\S]*?<\/style>/gi, ' ')
          .replace(/<[^>]+>/g, ' ')
    );

    const upcomingKeys = new Set();

    for (const movie of movies) {
      const title = normalizeMovieTitle(movie.title);

      if (title && pageText.includes(title)) {
        upcomingKeys.add(movie.key);
      }
    }

    officialStatusCache = {
      at: Date.now(),
      ok: true,
      upcomingKeys
    };
  } catch (error) {
    console.warn(
      '[ZENTRAL WEB] No pude comprobar próximos estrenos:',
      error?.message || error
    );

    officialStatusCache = {
      ...officialStatusCache,
      at: Date.now(),
      ok: false
    };
  }

  return officialStatusCache;
}

function canaryDateKey(value) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Atlantic/Canary',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date(value));
}

function shortDate(value) {
  return new Date(value).toLocaleDateString('es-ES', {
    timeZone: 'Atlantic/Canary',
    weekday: 'short',
    day: '2-digit',
    month: '2-digit'
  });
}

function shortDayMonth(value) {
  return new Date(value).toLocaleDateString('es-ES', {
    timeZone: 'Atlantic/Canary',
    day: '2-digit',
    month: '2-digit'
  });
}

function shortTime(value) {
  return new Date(value).toLocaleTimeString('es-ES', {
    timeZone: 'Atlantic/Canary',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function movieScheduleInfo(movieKey) {
  const now = Date.now();
  const today = canaryDateKey(new Date());

  const sessions = cinemaLive().sessions
    .filter(s => s.movieKey === movieKey)
    .sort((a, b) => new Date(a.startAt) - new Date(b.startAt));

  const future = sessions.filter(s => new Date(s.startAt).getTime() >= now);

  // Para decidir si una película está EN CARTELERA hoy deben contar
  // todas las sesiones del día, incluso las que ya hayan terminado.
  const allTodaySessions = sessions.filter(
    s => canaryDateKey(s.startAt) === today
  );

  // Estas sí son solo las sesiones de hoy que todavía no han empezado.
  const todaySessions = future.filter(
    s => canaryDateKey(s.startAt) === today
  );

  const firstFuture = future[0] || null;
  const firstFutureDay = firstFuture ? canaryDateKey(firstFuture.startAt) : null;

  return {
    sessions,
    future,
    todaySessions,
    allTodaySessions,
    firstFuture,
    firstFutureDay,
    isShowingToday: allTodaySessions.length > 0,
    isUpcoming:
      allTodaySessions.length === 0 &&
      Boolean(firstFuture) &&
      firstFutureDay > today
  };
}

/**
 * Guardamos las películas que el bot vio previamente como "próximo estreno".
 * Así, cuando llega ese día, podemos mostrar "ESTRENO HOY" sin marcar
 * falsamente como estreno cualquier película que ya llevaba días en cartelera.
 *
 * No se trata de la fecha nacional/oficial: es el primer día programado que
 * Zentral/Kinetike mostró mientras la película todavía estaba por estrenarse.
 */
async function syncPremiereTracking(live, official = null) {
  const today = canaryDateKey(new Date());
  const previous = getStore()?.moviePremiereTracking || {};
  const tracking = { ...previous };
  let changed = false;

  for (const movie of live.movies) {
    const info = movieScheduleInfo(movie.key);

    const officiallyUpcoming = official?.ok
      ? official.upcomingKeys.has(movie.key) && info.isUpcoming
      : info.isUpcoming;

    if (officiallyUpcoming && info.firstFutureDay) {
      const existing = tracking[movie.key];

      if (
        !existing ||
        existing.firstProgrammedDay !== info.firstFutureDay ||
        existing.trackedAsUpcoming !== true
      ) {
        tracking[movie.key] = {
          firstProgrammedDay: info.firstFutureDay,
          trackedAsUpcoming: true,
          firstSeenAt: existing?.firstSeenAt || new Date().toISOString()
        };
        changed = true;
      }
    }
  }

  // Limpieza suave para que el estado no crezca eternamente.
  for (const [key, value] of Object.entries(tracking)) {
    const day = value?.firstProgrammedDay;
    if (!day) continue;

    const ageDays = Math.floor(
      (new Date(`${today}T12:00:00Z`) - new Date(`${day}T12:00:00Z`)) / 86400000
    );

    if (ageDays > 30 && !live.movies.some(movie => movie.key === key)) {
      delete tracking[key];
      changed = true;
    }
  }

  if (changed) {
    await mutate(state => {
      state.moviePremiereTracking = tracking;
    });
  }

  return tracking;
}

export function classifyCarteleraMovie({
  officialOk = false,
  officialUpcoming = false,
  info = null
} = {}) {
  // Regla principal:
  // Kinetike/sesiones reales mandan sobre la etiqueta de la web.
  // Si hay al menos una sesión hoy, incluso si ya terminó, está EN CARTELERA.
  if (
    info?.isShowingToday ||
    (info?.allTodaySessions?.length || 0) > 0
  ) {
    return 'current';
  }

  // Si la web oficial responde, solo consideramos "próximo estreno"
  // una película marcada allí como próxima cuando NO tiene sesiones hoy.
  if (officialOk) {
    return officialUpcoming ? 'upcoming' : 'current';
  }

  // Fallback cuando la web oficial no responde.
  if (info?.isUpcoming && info?.firstFutureDay) {
    return 'upcoming';
  }

  if (
    (info?.future?.length || 0) > 0 ||
    (info?.sessions?.length || 0) > 0
  ) {
    return 'current';
  }

  return 'other';
}

function isTrackedPremiereToday(movieKey, tracking) {
  const today = canaryDateKey(new Date());
  const entry = tracking?.[movieKey];

  return Boolean(
    entry?.trackedAsUpcoming &&
    entry?.firstProgrammedDay === today
  );
}

function currentMovieLine(movie, tracking) {
  const info = movieScheduleInfo(movie.key);
  const premiereToday = isTrackedPremiereToday(movie.key, tracking);

  const next = info.future.slice(0, 5);

  if (!next.length) {
    return `**${movie.title}**${premiereToday ? ' 🔥 **ESTRENO HOY**' : ''}
↳ Sin sesiones futuras visibles`;
  }

  const firstDay = canaryDateKey(next[0].startAt);
  const firstDaySessions = next
    .filter(session => canaryDateKey(session.startAt) === firstDay)
    .map(session => shortTime(session.startAt))
    .join(' · ');

  return [
    `**${movie.title}**${premiereToday ? ' 🔥 **ESTRENO HOY**' : ''}`,
    `↳ ${shortDayMonth(next[0].startAt)} · ${firstDaySessions}`
  ].join('\n');
}

function upcomingMovieLine(movie) {
  const info = movieScheduleInfo(movie.key);

  if (!info.firstFuture) {
    return `**${movie.title}** 🆕 **PRÓXIMO ESTRENO**
↳ Sin sesiones futuras visibles`;
  }

  const firstDaySessions = info.future
    .filter(session => canaryDateKey(session.startAt) === info.firstFutureDay)
    .slice(0, 5)
    .map(session => shortTime(session.startAt))
    .join(' · ');

  return [
    `**${movie.title}** 🆕 **PRÓXIMO ESTRENO**`,
    `↳ Disponible en Zentral desde: **${shortDate(info.firstFuture.startAt)}**`,
    firstDaySessions ? `↳ ${firstDaySessions}` : ''
  ].filter(Boolean).join('\n');
}

export function freshnessLine(live = cinemaLive()) {
  const updated = live?.updatedAt ? new Date(live.updatedAt).getTime() : NaN;
  if (!Number.isFinite(updated)) return '-# Fuente: Kinetike · sesiones verificadas';
  return `-# Fuente: Kinetike · actualizado <t:${Math.floor(updated / 1000)}:R>`;
}

// Components V2 admite 4000 caracteres de texto en total. Con muchas
// películas de títulos largos la cartelera podía superarlos y Discord
// rechazaba el panel entero; ahora la lista se recorta con aviso.
export function fitLines(lines, budget = 1500) {
  const out = [];
  let used = 0;
  for (const line of lines) {
    const cost = line.length + 2;
    if (used + cost > budget && out.length) break;
    out.push(line);
    used += cost;
  }
  if (out.length < lines.length) {
    out.push(`-# …y ${lines.length - out.length} más en el menú de películas.`);
  }
  return out.join('\n\n');
}

function nextSessionText(movieKey) {
  const info = movieScheduleInfo(movieKey);

  if (!info.future.length) {
    return 'Sin sesiones próximas visibles';
  }

  return info.future.slice(0, 3).map(session =>
    `${shortDayMonth(session.startAt)} · ${shortTime(session.startAt)}`
  ).join('  ·  ');
}

export async function carteleraPanel() {
  const live = cinemaLive();
  const official = await officialUpcomingKeys(live.movies);
  const tracking = await syncPremiereTracking(live, official);

  const currentMovies = [];
  const upcomingMovies = [];
  const otherMovies = [];

  for (const movie of live.movies) {
    const info = movieScheduleInfo(movie.key);

    const status = classifyCarteleraMovie({
      officialOk: official.ok,
      officialUpcoming: official.upcomingKeys.has(movie.key),
      info
    });

    if (status === 'upcoming') {
      upcomingMovies.push(movie);
    } else if (status === 'current') {
      currentMovies.push(movie);
    } else {
      otherMovies.push(movie);
    }
  }

  const summary = live.movies.length
    ? `**${currentMovies.length} en cartelera**${upcomingMovies.length ? ` · **${upcomingMovies.length} próximos estrenos**` : ''}`
    : 'No hay una cartelera verificada disponible ahora mismo.';

  const c = container()
    .addSectionComponents(
      brandedHeader(
        '🎞️ Cartelera de Zentral',
        summary
      )
    );

  // Primero enseñamos pósters de películas que ya están en cartelera.
  // Si hay menos de 4, completamos con próximos estrenos.
  const orderedPosterMovies = [
    ...currentMovies,
    ...upcomingMovies,
    ...otherMovies
  ];

  const posterMovies = orderedPosterMovies
    .filter(movie => movie.posterUrl)
    .slice(0, 4);

  const files = [];

  if (posterMovies.length) {
    const fetched = await Promise.all(
      posterMovies.map(movie => posterAttachment(movie))
    );

    const galleryItems = [];

    for (let i = 0; i < posterMovies.length; i++) {
      const media = fetched[i];
      if (!media?.url) continue;

      galleryItems.push(
        new MediaGalleryItemBuilder()
          .setURL(media.url)
          .setDescription(`Póster de ${posterMovies[i].title}`)
      );

      if (media.attachment) {
        files.push({
          attachment: media.attachment,
          name: media.name
        });
      }
    }

    if (galleryItems.length) {
      c.addMediaGalleryComponents(
        new MediaGalleryBuilder().addItems(...galleryItems)
      );
    }
  }

  if (currentMovies.length) {
    c.addSeparatorComponents(divider());
    c.addTextDisplayComponents(td('## 🎬 En cartelera'));

    const currentList = fitLines(
      currentMovies.map(movie => currentMovieLine(movie, tracking)),
      1600
    );

    c.addTextDisplayComponents(td(currentList));
  }

  if (upcomingMovies.length) {
    c.addSeparatorComponents(divider());
    c.addTextDisplayComponents(td('## 🆕 Próximos estrenos'));

    const upcomingList = fitLines(
      upcomingMovies.map(upcomingMovieLine),
      900
    );

    c.addTextDisplayComponents(td(upcomingList));
  }

  if (otherMovies.length) {
    c.addSeparatorComponents(divider());
    c.addTextDisplayComponents(
      td(
        `## 🎟️ Otras películas programadas\n${fitLines(
          otherMovies.map(movie => `**${movie.title}**\n↳ ${nextSessionText(movie.key)}`),
          700
        )}`
      )
    );
  }

  if (live.movies.length) {
    const select = movieSelect(
      'movie:details',
      'Elige película · ver ficha y sesiones'
    );

    if (select) {
      c.addSeparatorComponents(divider());
      c.addActionRowComponents(select);
    }
  }

  c.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setLabel('Venta online')
        .setEmoji('🎟️')
        .setStyle(ButtonStyle.Link)
        .setURL(config.kinetikeUrl),

      new ButtonBuilder()
        .setLabel('Web del cine')
        .setEmoji('🌐')
        .setStyle(ButtonStyle.Link)
        .setURL(config.website)
    )
  );

  if (live.stale) {
    c.addTextDisplayComponents(
      td('⚠️ _La fuente está temporalmente desactualizada. No mostramos horarios inventados._')
    );
  }
  c.addTextDisplayComponents(td(freshnessLine(live)));

  const payload = v2Payload(c);

  if (files.length) {
    payload.files = [...(payload.files || []), ...files];
  }

  return payload;
}

function metadata(movie) {
  return [movie.duration, movie.ageRating ? `Clasificación ${movie.ageRating}` : null, movie.versionText, ...(movie.genres||[])].filter(Boolean).join(' · ');
}

export function sessionLines(sessions, nowValue=Date.now()) {
  const visible=visibleSessionStates(sessions,{nowValue,cutoffMinutes:config.onlineSalesCutoffMinutes});
  if(!visible.length) return 'No hay próximas sesiones verificadas disponibles ahora mismo.';
  const byDay=new Map();
  for(const item of visible) {
    const day=canaryDateKey(item.session.startAt);
    if(!byDay.has(day)) byDay.set(day,[]);
    byDay.get(day).push(item);
  }
  const lines=[];
  for(const items of [...byDay.values()].slice(0,5)) {
    const label=new Date(items[0].session.startAt).toLocaleDateString('es-ES',{
      timeZone:'Atlantic/Canary',weekday:'short',day:'2-digit',month:'2-digit'
    });
    const times=items.slice(0,8).map(({session:s,seats,boxoffice})=>{
      const time=new Date(s.startAt).toLocaleTimeString('es-ES',{
        timeZone:'Atlantic/Canary',hour:'2-digit',minute:'2-digit'
      });
      const room=s.room?` S${s.room}`:'';
      const available=seats!=null?` 🪑${seats}`:'';
      const state=boxoffice?' 🏪':'';
      return `**${time}**${room}${available}${state}`;
    }).join(' · ');
    lines.push(`• **${label}** — ${times}`);
  }
  if(byDay.size>5) lines.push('-# 🪑 butacas libres cuando el contador está publicado · 🏪 venta en taquilla');
  else if(lines.length) lines.push('-# 🪑 butacas libres cuando el contador está publicado · 🏪 venta en taquilla');
  return lines.join('\n');
}


function canaryDateKeyLive(value) {
  return new Intl.DateTimeFormat('en-CA', {timeZone:'Atlantic/Canary',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));
}

function durationMinutes(movie) {
  const m=String(movie?.duration||'').match(/(\d{2,3})/);
  return m ? Number(m[1]) : null;
}

function minutesLabel(minutes) {
  const n=Math.max(0,Math.ceil(minutes));
  if(n<60) return `${n} min`;
  const h=Math.floor(n/60), m=n%60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

function progressBar(value) {
  const pct=Math.max(0,Math.min(100,Math.round(value)));
  const filled=Math.round(pct/10);
  return `${'█'.repeat(filled)}${'░'.repeat(10-filled)} **${pct}%**`;
}

function sessionOnlineState(session, now=Date.now()) {
  const minutes=(new Date(session.startAt).getTime()-now)/60000;
  return {
    minutes,
    online: minutes>config.onlineSalesCutoffMinutes && session.onlineSalesOpen!==false && Boolean(session.purchaseUrl)
  };
}

export function liveNowPanel(nowValue=Date.now()) {
  const live=cinemaLive();
  const now=Number(nowValue);
  const today=canaryDateKeyLive(now);
  const movies=new Map(live.movies.map(m=>[m.key,m]));
  const rooms=['1','2','3','4'];
  const blocks=[];
  const buyButtons=[];

  for(const room of rooms) {
    const sessions=live.sessions
      .filter(s=>String(s.room||'')===room && canaryDateKeyLive(s.startAt)===today)
      .sort((a,b)=>new Date(a.startAt)-new Date(b.startAt));

    let current=null;
    for(const session of sessions) {
      const movie=movies.get(session.movieKey);
      const mins=durationMinutes(movie);
      if(!mins) continue;
      const start=new Date(session.startAt).getTime();
      const end=start+mins*60000;
      if(start<=now && now<end) { current={session,movie,start,end,mins}; break; }
    }

    const future=sessions.filter(s=>new Date(s.startAt).getTime()>now).sort((a,b)=>new Date(a.startAt)-new Date(b.startAt));
    const next=current ? future.find(s=>new Date(s.startAt).getTime()>=current.end-60_000) || future[0] : future[0];

    if(current) {
      const elapsed=(now-current.start)/60000;
      const pct=(elapsed/current.mins)*100;
      const remaining=(current.end-now)/60000;
      const endTime=shortTime(current.end);
      let text=`## 🟢 Sala ${room} · EN CURSO\n**${current.movie?.title||'Película'}**\n🕒 ${shortTime(current.start)} → **${endTime} aprox.**\n${progressBar(pct)} · ⏳ **${minutesLabel(remaining)}** aprox.`;
      if(next) {
        const nm=movies.get(next.movieKey);
        const sale=sessionOnlineState(next,now);
        text+=`\n\n🎬 **Próxima sesión:** ${shortTime(next.startAt)} · ${nm?.title||'Película'}`;
        if(sale.online) {
          buyButtons.push(new ButtonBuilder().setLabel(`S${room} · ${shortTime(next.startAt)}`).setEmoji('🎟️').setStyle(ButtonStyle.Link).setURL(next.purchaseUrl));
        } else if(sale.minutes>0) {
          text+=`\n🔒 Venta online cerrada · 🏪 **Entradas en taquilla**`;
        }
      }
      blocks.push(text);
      continue;
    }

    if(next) {
      const movie=movies.get(next.movieKey);
      const sale=sessionOnlineState(next,now);
      let icon='🔵', status='PRÓXIMA SESIÓN';
      if(sale.minutes<=15) { icon='🟠'; status='EMPIEZA YA'; }
      else if(sale.minutes<=45) { icon='🟡'; status='EMPIEZA PRONTO'; }
      let text=`## ${icon} Sala ${room} · ${status}\n**${movie?.title||'Película'}**\n🕒 **${shortTime(next.startAt)}** · ⏱️ empieza en **${minutesLabel(sale.minutes)}**`;
      if(sale.online) {
        buyButtons.push(new ButtonBuilder().setLabel(`S${room} · ${shortTime(next.startAt)}`).setEmoji('🎟️').setStyle(ButtonStyle.Link).setURL(next.purchaseUrl));
      } else {
        text+=`\n🔒 Venta online cerrada · 🏪 **Entradas en taquilla**`;
      }
      blocks.push(text);
      continue;
    }

    blocks.push(`## ⚫ Sala ${room} · FINALIZADO POR HOY\nNo quedan más sesiones programadas para hoy.`);
  }

  const stamp=Math.floor(now/1000);
  const c=container(ACCENTS.green)
    .addSectionComponents(
      brandedHeader(
        '🎬 Zentral Center · EN DIRECTO',
        `📅 **${new Date(now).toLocaleDateString('es-ES',{timeZone:'Atlantic/Canary'})}** · actualizado <t:${stamp}:R>`
      )
    )
    .addSeparatorComponents(divider());

  c.addTextDisplayComponents(td(blocks.join('\n\n────────────\n\n')));

  if(buyButtons.length) {
    c.addSeparatorComponents(divider());
    c.addTextDisplayComponents(td(`### 🎟️ Compra online\nDisponible solo cuando faltan **más de ${config.onlineSalesCutoffMinutes} min** para la sesión.`));
    c.addActionRowComponents(new ActionRowBuilder().addComponents(...buyButtons.slice(0,4)));
  } else {
    c.addSeparatorComponents(divider());
    c.addTextDisplayComponents(td(`ℹ️ La venta online se cierra cuando faltan **${config.onlineSalesCutoffMinutes} min o menos**. En ese caso, compra la entrada directamente en **taquilla**.`));
  }

  if(live.stale) c.addTextDisplayComponents(td('⚠️ _Usando la última cartelera verificada. Los horarios podrían haber cambiado._'));
  return v2Payload(c);
}

export function movieDetailsPanel(movie, sessions, { mediaUrl=null, recommendation=false }={}) {
  const live=cinemaLive();
  const c=container();
  const communityRatings=Object.values(getStore()?.ratings?.[movie.key]||{})
    .map(row=>Number(row?.stars)).filter(stars=>stars>=1&&stars<=5);
  const ratingLine=communityRatings.length
    ? `\n⭐ **${(communityRatings.reduce((a,b)=>a+b,0)/communityRatings.length).toFixed(1)}/5** · ${communityRatings.length} valoración(es) de la comunidad`
    : '';
  const heading=`# ${recommendation?'🍿 ': '🎬 '}${movie.title}\n${metadata(movie)||'En cartelera'}${ratingLine}`;
  const section=new SectionBuilder().addTextDisplayComponents(td(heading));
  const poster=mediaUrl || movie.posterUrl;
  if(poster) section.setThumbnailAccessory(new ThumbnailBuilder().setURL(poster).setDescription(`Póster de ${movie.title}`));
  c.addSectionComponents(section);

  if(movie.synopsis) {
    c.addSeparatorComponents(divider());
    c.addTextDisplayComponents(td(`## Sinopsis\n${truncate(movie.synopsis,900)}`));
  }

  c.addSeparatorComponents(divider());
  c.addTextDisplayComponents(td(`## 🎟️ Sesiones\n${sessionLines(sessions)}`));

  for(const row of buyRows(sessions, config.kinetikeUrl)) c.addActionRowComponents(row);

  const actions=[
    new ButtonBuilder().setCustomId(`moviefollow:${movie.key}`).setLabel('Seguir').setEmoji('🔔').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`movierate:${movie.key}`).setLabel('Valorar').setEmoji('⭐').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`movietrailer:${movie.key}`).setLabel('Ver tráiler juntos').setEmoji('▶️').setStyle(ButtonStyle.Secondary)
  ];
  if(movie.trailerUrl) actions.push(new ButtonBuilder().setLabel('Abrir tráiler').setEmoji('🎬').setStyle(ButtonStyle.Link).setURL(movie.trailerUrl));
  actions.push(new ButtonBuilder().setLabel('Web').setEmoji('🌐').setStyle(ButtonStyle.Link).setURL(config.website));
  c.addActionRowComponents(new ActionRowBuilder().addComponents(...actions.slice(0,5)));

  if(live.stale) c.addTextDisplayComponents(td('⚠️ _La cartelera está usando la última copia válida. Las horas podrían haber cambiado._'));
  c.addTextDisplayComponents(td(freshnessLine(live)));
  return v2Payload(c);
}

export function reviewPanel(movie, text, username) {
  const c=container(ACCENTS.gold);
  const section=new SectionBuilder().addTextDisplayComponents(
    td(`# ⭐ ${movie.title}\n> ${truncate(String(text||''),600)}\n\n-# Reseña de ${username} · sin spoilers`)
  );
  if(movie.posterUrl) {
    section.setThumbnailAccessory(
      new ThumbnailBuilder().setURL(movie.posterUrl).setDescription(`Póster de ${movie.title}`)
    );
  }
  c.addSectionComponents(section);
  return v2Payload(c);
}

export function buyRows(sessions, fallbackUrl) {
  const cutoffMs=config.onlineSalesCutoffMinutes*60_000;
  const now=Date.now();
  const buttons = sessions
    .filter(s => s.onlineSalesOpen !== false && s.purchaseUrl && (new Date(s.startAt).getTime()-now)>cutoffMs)
    .slice(0, 10)
    .map(s => {
      const date = new Date(s.startAt);

      const day = date.toLocaleDateString('es-ES', {
        timeZone: 'Atlantic/Canary',
        day: '2-digit',
        month: '2-digit'
      });

      const time = date.toLocaleTimeString('es-ES', {
        timeZone: 'Atlantic/Canary',
        hour: '2-digit',
        minute: '2-digit'
      });

      return {
        label: `${day} · ${time}${s.room ? ` · S${s.room}` : ''}`,
        url: s.purchaseUrl
      };
    });

  const rows = [];

  for (let i = 0; i < buttons.length; i += 5) {
    rows.push(
      new ActionRowBuilder().addComponents(
        ...buttons.slice(i, i + 5).map(x =>
          new ButtonBuilder()
            .setLabel(x.label)
            .setEmoji('🎟️')
            .setStyle(ButtonStyle.Link)
            .setURL(x.url)
        )
      )
    );
  }

  const futureSessions=sessions.filter(s=>new Date(s.startAt).getTime()>Date.now());
  if (!rows.length && fallbackUrl && !futureSessions.length) {
    rows.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setLabel('Abrir venta online')
          .setEmoji('🎟️')
          .setStyle(ButtonStyle.Link)
          .setURL(fallbackUrl)
      )
    );
  }

  return rows;
}
