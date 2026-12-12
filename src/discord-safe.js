function normalizePayload(payload) {
  return typeof payload === 'string' ? { content: payload } : { ...(payload || {}) };
}

function isUnknownReplyReference(error) {
  if (!error) return false;
  if (error.code === 10008) return true; // Unknown Message
  if (error.code === 50035 && error?.rawError?.errors?.message_reference) return true;
  return Boolean(error?.rawError?.errors?.message_reference);
}

export async function safeMessageReply(message, payload) {
  const base = normalizePayload(payload);

  // Discord puede borrar el mensaje original mientras un comando largo (p.ej. !refresh)
  // sigue trabajando. failIfNotExists=false evita que una referencia desaparecida tumbe el bot.
  try {
    return await message.reply({ ...base, failIfNotExists: false });
  } catch (error) {
    if (!isUnknownReplyReference(error)) throw error;

    // Fallback definitivo: enviar al canal sin message_reference.
    if (!message?.channel?.send) throw error;
    return message.channel.send(base);
  }
}

export { isUnknownReplyReference };
