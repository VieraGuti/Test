import fs from 'node:fs/promises';
import path from 'node:path';
import { PermissionFlagsBits } from 'discord.js';
import { ROOT, config } from './config.js';
import { detectSpoiler } from './spoiler.js';
import { findMovieInText } from './cinema.js';
import { normalizeText, truncate } from './utils.js';
import { mutate, getStore } from './store.js';

const activity = new Map();
const channelMovieContext = new Map();
let blocked = [];
let lastActivityCleanup = 0;

export async function loadBlockedWords() {
  const txt = await fs
    .readFile(path.join(ROOT, 'data', 'blocked-words.txt'), 'utf8')
    .catch(() => '');

  blocked = txt
    .split(/\r?\n/)
    .map(s => normalizeText(s))
    .filter(s => s && !s.startsWith('#'));
}

function isStaff(member) {
  return Boolean(
    member?.permissions?.has(PermissionFlagsBits.ManageMessages) ||
    member?.roles?.cache?.some(role =>
      ['Staff', 'Zentral Staff', 'Administrador'].includes(role.name)
    )
  );
}

function isModeratedChannel(message) {
  const wanted = String(config.moderationChannel || 'cine-charla').toLowerCase();
  if (wanted === '*' || wanted === 'all') return true;

  const ownName = String(message.channel?.name || '').toLowerCase();
  const parentName = String(message.channel?.parent?.name || '').toLowerCase();

  return ownName === wanted || parentName === wanted;
}

function stripInvisible(value = '') {
  return String(value).replace(/[\u200B-\u200D\uFEFF\u2060]/g, '');
}

function linkProbe(value = '') {
  return stripInvisible(value)
    .replace(/\s*([.:/])\s*/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 $2');
}

function extractLinkHosts(value = '') {
  const text = linkProbe(value);
  const hosts = [];
  const re = /(?:https?:\/\/)?(?:www\.)?((?:[a-z0-9-]+\.)+(?:com|net|org|gg|es|io|co|app|dev|me|tv|xyz))(?::\d+)?(?:\/[^\s]*)?/gi;
  let match;
  while ((match = re.exec(text))) hosts.push(String(match[1] || '').toLowerCase());
  return hosts;
}

function isAllowedDomain(host) {
  return (config.allowedDomains || []).some(domain => host === domain || host.endsWith(`.${domain}`));
}

function containsDisallowedLink(value = '') {
  const text = linkProbe(value);

  if (config.deleteDiscordInvites && /(?:discord\.gg\/|discord(?:app)?\.com\/invite\/)/i.test(text)) {
    return true;
  }

  const hosts = extractLinkHosts(text);
  if (!hosts.length) return false;
  return hosts.some(host => !isAllowedDomain(host));
}

function blockedWord(value = '') {
  const text = normalizeText(stripInvisible(value));
  return blocked.find(word => text.includes(word));
}

function capsSpam(value = '') {
  if (!config.capsFilterEnabled) return false;

  const letters = [...String(value)].filter(char =>
    /[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/.test(char)
  );

  if (letters.length < config.capsMinLength) return false;

  const uppercase = letters.filter(char =>
    char === char.toUpperCase() && char !== char.toLowerCase()
  ).length;

  return (uppercase / letters.length) * 100 > config.capsMaxPercent;
}

function canonicalSpamText(value = '') {
  return normalizeText(stripInvisible(value))
    .replace(/https?:\/\/\S+/g, '<url>')
    .replace(/\d+/g, '#')
    .replace(/(.)\1{3,}/g, '$1$1')
    .replace(/[^a-z0-9áéíóúüñ#<> ]+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function spamContentSignal(content = '', {
  userMentions = 0,
  roleMentions = 0,
  everyoneMention = false,
  attachmentCount = 0
} = {}) {
  const raw = stripInvisible(content);

  const repeatedCharacter = /(\S)\1{11,}/u.test(raw);
  const repeatedPunctuation = /([!?.,*_~\-])\1{10,}/u.test(raw);
  const lineFlood = raw.split(/\r?\n/).length > 14;
  const emojiCount = (raw.match(/\p{Extended_Pictographic}/gu) || []).length;
  const emojiFlood = emojiCount > 18;
  const mentionCount = Number(userMentions || 0) + Number(roleMentions || 0) + (everyoneMention ? 5 : 0);
  const mentionFlood = mentionCount > config.maxMentions;
  const attachmentFlood = Number(attachmentCount || 0) > 6;

  if (emojiFlood) return 'demasiados emojis en un solo mensaje';
  if (repeatedCharacter || repeatedPunctuation) return 'caracteres repetidos de forma masiva';
  if (lineFlood) return 'demasiadas líneas en un solo mensaje';
  if (mentionFlood) return 'demasiadas menciones';
  if (attachmentFlood) return 'demasiados archivos adjuntos de golpe';
  if (capsSpam(raw)) return 'mayúsculas excesivas';

  return null;
}

function cleanupActivity(now) {
  if (now - lastActivityCleanup < 60_000) return;
  lastActivityCleanup = now;

  const maxAge = Math.max(30, config.spamWindowSeconds * 4) * 1000;

  for (const [key, entries] of activity.entries()) {
    const fresh = entries.filter(entry => now - entry.at < maxAge);
    if (fresh.length) activity.set(key, fresh);
    else activity.delete(key);
  }
}

function spamReason(message) {
  const contentSignal = spamContentSignal(message.content || '', {
    userMentions: message.mentions?.users?.size || 0,
    roleMentions: message.mentions?.roles?.size || 0,
    everyoneMention: Boolean(message.mentions?.everyone),
    attachmentCount: message.attachments?.size || 0
  });

  if (contentSignal) return contentSignal;

  const now = Date.now();
  cleanupActivity(now);

  const key = `${message.guildId}:${message.channelId}:${message.author.id}`;
  const windowMs = config.spamWindowSeconds * 1000;
  const recent = (activity.get(key) || []).filter(entry => now - entry.at < windowMs);

  const normalized = normalizeText(stripInvisible(message.content || ''));
  const canonical = canonicalSpamText(message.content || '');

  recent.push({
    at: now,
    text: normalized,
    canonical
  });

  activity.set(key, recent);

  if (recent.length > config.spamMaxMessages) {
    return `demasiados mensajes en ${config.spamWindowSeconds} segundos`;
  }

  if (
    normalized.length > 2 &&
    recent.filter(entry => entry.text === normalized).length >= 3
  ) {
    return 'mensaje repetido';
  }

  if (
    canonical.length > 3 &&
    recent.filter(entry => entry.canonical === canonical).length >= 3
  ) {
    return 'mensajes casi idénticos repetidos';
  }

  return null;
}

function messageTextBlob(message) {
  const parts = [];

  if (message?.content) parts.push(message.content);

  for (const embed of message?.embeds || []) {
    if (embed?.title) parts.push(embed.title);
    if (embed?.description) parts.push(embed.description);

    for (const field of embed?.fields || []) {
      if (field?.name) parts.push(field.name);
      if (field?.value) parts.push(field.value);
    }
  }

  try {
    const json = (message?.components || []).map(component =>
      typeof component?.toJSON === 'function' ? component.toJSON() : component
    );
    parts.push(JSON.stringify(json));
  } catch {}

  return parts.join(' ');
}

async function replyMovieContext(message) {
  try {
    if (!message.reference?.messageId) return null;
    const ref = await message.channel.messages.fetch(message.reference.messageId);
    return findMovieInText(messageTextBlob(ref));
  } catch {
    return null;
  }
}

function recentContext(channelId) {
  const value = channelMovieContext.get(channelId);
  if (!value || Date.now() - value.at > config.spoilerContextSeconds * 1000) {
    return null;
  }
  return value.movie;
}

async function logModeration(message, reason, excerpt) {
  const channel = message.guild.channels.cache.find(
    item => item.name === config.modLogChannel
  );

  if (!channel?.isTextBased()) return;

  await channel.send({
    content:
      `🛡️ **Moderación** · <@${message.author.id}> · #${message.channel.name}\n` +
      `**Motivo:** ${reason}\n` +
      `**Mensaje:** ${truncate(excerpt || '(sin texto)', 700)}`
  }).catch(() => {});
}

async function warn(message, reason) {
  const id = message.author.id;

  await mutate(state => {
    state.warnings[id] ||= [];
    state.warnings[id].push({
      at: new Date().toISOString(),
      reason
    });
    state.warnings[id] = state.warnings[id].slice(-20);
  });

  await message.author.send(
    `Tu mensaje en **${message.guild.name}** se eliminó: **${reason}**. ` +
    `Si crees que fue un error, puedes abrir una consulta con el personal.`
  ).catch(() => {});

  if (config.autoTimeoutAfter > 0) {
    const dayAgo = Date.now() - 86400000;
    const count = (getStore().warnings[id] || []).filter(
      warning => new Date(warning.at).getTime() > dayAgo
    ).length;

    if (
      count >= config.autoTimeoutAfter &&
      message.member?.moderatable
    ) {
      await message.member.timeout(
        10 * 60 * 1000,
        'Moderación automática'
      ).catch(() => {});
    }
  }
}

export async function moderateMessage(message) {
  if (!message.guild || message.author.bot) return false;
  if (!isModeratedChannel(message)) return false;

  const content = message.content || '';
  const staff = isStaff(message.member);

  const mentioned = findMovieInText(content);
  if (mentioned) {
    channelMovieContext.set(message.channelId, {
      movie: mentioned,
      at: Date.now(),
      authorId: message.author.id
    });
  }

  let reason = null;

  /*
   * El staff puede compartir enlaces oficiales sin que el bot se los borre.
   * Anti-spam y anti-spoiler sí se aplican a todos los humanos del canal:
   * así un administrador puede probarlos y nadie publica spoilers por error.
   */
  if (!staff && config.deleteLinks && containsDisallowedLink(content)) {
    reason = 'no se permiten enlaces externos en los canales públicos';
  }

  if (!reason) {
    const word = blockedWord(content);
    if (word) reason = 'lenguaje no permitido';
  }

  if (!reason && config.antiSpamEnabled) {
    const spam = spamReason(message);
    if (spam) reason = `spam: ${spam}`;
  }

  if (!reason && config.antiSpoilerEnabled) {
    const recent = config.spoilerContextEnabled ? recentContext(message.channelId) : null;
    const replied = await replyMovieContext(message);

    const result = detectSpoiler({
      content,
      movieMention: Boolean(mentioned),
      recentMovieContext: Boolean(recent),
      repliedMovieContext: Boolean(replied)
    });

    if (result.isSpoiler) {
      reason = `spoiler detectado (${result.reason})`;
    }
  }

  if (!reason) return false;

  const excerpt = content || '[mensaje sin texto]';

  await message.delete().catch(() => {});
  await warn(message, reason);
  await logModeration(message, reason, excerpt);

  return true;
}
