import { money, normalizeText } from './utils.js';

/**
 * Reglas oficiales de cumpleaños de Zentral Center.
 *
 * Estas reglas salen de respuestas reales del personal del cine y NO deben
 * mezclarse con la tarifa normal de entradas (día del espectador, matinal, etc.).
 * Los packs de cumpleaños mantienen su precio por niño todos los días.
 */
export const BIRTHDAY_POLICY = Object.freeze({
  minChildren: 7,
  maxChildren: null,
  mealTiming: 'after_movie',
  mealDuration: 'toda la tarde',
  mealPlace: 'bar/cafetería junto al cine',
  mealItems: ['Nuggets', 'papas fritas', 'paninis'],
  leadTimeDays: 7,
  depositEur: 50,
  adultsIncluded: false,
  adultConsumptionSeparate: true,
  hasPlayground: false,
  requiredForRequest: ['fecha', 'película', 'número de niños']
});

function normalize(raw = '') {
  return normalizeText(raw)
    .replace(/@/g, 'a')
    .replace(/\s+/g, ' ')
    .trim();
}


export function birthdayReplyKind(rawText = '') {
  const t = normalize(rawText);
  if (!t) return null;

  // Respuestas cortas que, dentro de un cumpleaños activo, pertenecen al
  // formulario conversacional y nunca deben reinterpretarse como títulos.
  if (/^(?:si|sí|vale|ok|okay|perfecto|genial|de acuerdo|correcto|entendido|listo|bien|me sirve|esta bien|está bien|adelante|confirmo|confirmado)$/.test(t)) {
    return 'affirm';
  }
  if (/^(?:no|mejor no|ahora no|todavia no|todavía no|dejalo|déjalo)$/.test(t)) {
    return 'decline';
  }
  if (/\b(?:no digo|me referia|me refería|queria decir|quería decir)\b.*\b(?:cumple|cumpleanos|cumpleaños|perfecto|vale|bien)\b/.test(t)) {
    return 'correction';
  }
  if (/^(?:cambiar|modificar|quiero cambiar|mejor cambiar|otra opcion|otra opción)$/.test(t)) {
    return 'change';
  }
  return null;
}

export function birthdayPlanReady(plan = {}) {
  return (
    Number.isFinite(plan.children) &&
    plan.children >= BIRTHDAY_POLICY.minChildren &&
    Array.isArray(plan.dateKeys) &&
    plan.dateKeys.length > 0 &&
    Boolean(plan.movieKey) &&
    Number.isFinite(plan.pack)
  );
}

export function birthdayHandoffSummary(plan = {}, cinemaConfig = {}) {
  const bits = ['Solicitud de cumpleaños'];
  if (Number.isFinite(plan.children)) bits.push(`${plan.children} niño${plan.children === 1 ? '' : 's'}`);
  if (Number.isFinite(plan.adults) && plan.adults > 0) bits.push(`${plan.adults} adulto${plan.adults === 1 ? '' : 's'}`);
  if (plan.movieTitle) bits.push(plan.movieTitle);
  if (Array.isArray(plan.dateKeys) && plan.dateKeys[0]) bits.push(plan.dateKeys[0]);
  if (Number.isFinite(plan.pack)) {
    const pack = birthdayPackRows(cinemaConfig).find(row => row.number === Number(plan.pack));
    bits.push(pack ? `Opción ${pack.number} · ${money(pack.pricePerChild)}/niño` : `Opción ${plan.pack}`);
    if (pack && Number.isFinite(plan.children)) bits.push(`total infantil ${money(pack.pricePerChild * plan.children)}`);
  }
  return bits.join(' · ');
}

export function birthdayPackNumber(rawText = '') {
  const t = normalize(rawText);
  const explicit = t.match(/\b(?:pack|opcion|opción)\s*(?:numero\s*)?([1-3])\b/);
  if (explicit) return Number(explicit[1]);

  // En contexto de cumpleaños, mencionar el precio identifica el pack.
  // Ojo: preguntar por la merienda (o por una alergia en la merienda) NO es
  // elegir el Pack 3; antes eso cambiaba el pack sin que el cliente lo pidiera.
  if (/\b15(?:[.,]00)?\s*(?:€|euros?)?\b/.test(t)) return 3;
  if (/\b(?:quiero|elegimos|elijo|ponme|ponedme|me quedo con|nos quedamos con|seria|sería)\b[^.]{0,24}\bmerienda\b/.test(t)) return 3;
  if (/\b8(?:[.,]00)?\s*(?:€|euros?)?\b/.test(t)) return 2;
  if (/\b5(?:[.,]00)?\s*(?:€|euros?)?\b/.test(t) && /\b(?:solo|entrada)\b/.test(t)) return 1;
  return null;
}

export function birthdayQuestionKinds(rawText = '') {
  const t = normalize(rawText);
  if (!t) return ['unknown'];

  const kinds = [];
  const add = kind => { if (!kinds.includes(kind)) kinds.push(kind); };

  if (/\b(?:maximo|maxima|cuantos ninos como maximo)\b/.test(t)) add('maximum');
  if (/\b(?:minimo|minima|cuantos ninos minimo)\b/.test(t)) add('minimum');
  // QA real 2026-12-13: tarta de fuera SÍ (confirmado por Angel); el bot ni
  // entendía la pregunta. Decoración/globos y alergias no están confirmadas:
  // se derivan al personal sin inventar y sin perder el contexto del plan.
  if (/\b(?:tarta|pastel|bizcocho)\b/.test(t)) add('cake');
  if (/\b(?:decoracion|decoración|globos?|pinata|piñata|guirnaldas?|carteles?|photocall)\b/.test(t)) add('decoration');
  if (/\b(?:celiac|alergi|intoleran|sin gluten|sin lactosa|frutos secos)/.test(t)) add('allergy');
  if (/\b(?:senal|señal|deposito|depósito|anticipo|pagar por adelantado|dejar pagado)\b/.test(t)) add('deposit');
  if (/\b(?:como (?:lo |la )?reservo|como se reserva|como reservar|quiero reservar|para reservar|pasos para reservar)\b/.test(t)) add('how_to_book');

  if (
    /\b(?:menu|menus|comer|comida).*(?:padres|adultos)|(?:padres|adultos).*(?:menu|menus|comer|comida)\b/.test(t) ||
    /\b(?:solo|solamente)\s+(?:es\s+)?(?:para\s+)?(?:ninos|ninas|peques)\b/.test(t)
  ) add('adults');

  if (/\b(?:parque|zona de juegos|ludoteca|parque de bolas)\b/.test(t)) add('playground');

  // Cuando ya hay un pack elegido, el cliente puede querer ver/cambiar las otras opciones.
  // Debe responder con los 3 packs, no repetir únicamente el pack seleccionado.
  if (
    /\b(?:que|qué|cuales|cuáles)\s+(?:otras?\s+)?opciones?\s+(?:hay|tienen|teneis|tenéis)\b/.test(t) ||
    /\b(?:otras?\s+opciones?|los otros packs?|otros packs?)\b/.test(t) ||
    /\baparte\s+de\s+(?:la\s+)?(?:opcion\s+)?[1-3]\b/.test(t) ||
    /\b(?:opciones?|packs?)\s+aparte\s+de\b/.test(t) ||
    /\b(?:ver|dígame|decirme|recordar|recuerdame|recuérdame)\s+(?:las\s+)?(?:opciones?|packs?)\b/.test(t)
  ) add('pack_options');

  // Pregunta por el contenido completo de un pack, no por la merienda aislada.
  if (
    /(?:pack|opcion|\b15\b|\b8\b|\b5\b).*(?:incluye|viene|lleva|trae)/.test(t) ||
    /(?:incluye|viene|lleva|trae).*(?:pack|opcion|\b15\b|\b8\b|\b5\b)/.test(t) ||
    /entrada.*(?:combo|merienda)/.test(t)
  ) add('pack_contents');

  if (/\b(?:antes o despues|antes|despues).*(?:pelicula|merienda)|(?:merienda).*(?:antes|despues)\b/.test(t) || /\bduracion\b.*\bmerienda\b|\bmerienda\b.*\b(?:dura|duracion|cuanto tiempo|hasta que hora)\b/.test(t)) add('meal_timing');
  if (/\b(?:que ponen de merienda|que lleva la merienda|merienda|nuggets|paninis|papas fritas)\b/.test(t)) add('meal');
  if (/\b(?:zona de celebracion|donde es la celebracion|donde se hace|cafeteria)\b/.test(t)) add('venue');
  if (/\b(?:precio|precios|cuesta|coste|vale).*(?:igual|mismo).*(?:todos los dias|cada dia)|(?:igual|mismo).*(?:precio|precios).*(?:dia)\b/.test(t)) add('same_price_days');
  if (/\b(?:recog(?:er|ida|emos|en|es)|hora de recogida|dejar a los ninos|dejarme a los ninos)\b/.test(t)) add('pickup');

  // Pregunta real de padres: "para el 2 de octubre, ¿qué películas tendría?"
  if (
    /\b(?:que|qué|cuales|cuáles)\s+(?:pelis|peliculas|películas)\b/.test(t) ||
    /\b(?:pelis|peliculas|películas)\s+(?:hay|tienen|tendrian|tendrían|habria|habría)\b/.test(t)
  ) add('movies_for_date');

  // "Infórmame cuando haya peli para esa fecha": captar el lead, no perderlo.
  if (
    /\b(?:informame|avisame|avisadme|escribeme|decidme|dígame)\b.*\b(?:cuando|en cuanto)\b/.test(t) ||
    /\bcuando\b.*\b(?:haya|salga|publiquen|tengais|tengan)\b.*\b(?:peli|pelicula|cartelera|horario)/.test(t) ||
    /\b(?:quiero|ponme|activa|activame)\b.*\baviso\b/.test(t)
  ) add('watch_request');

  if (/\b(?:que hora|horario|horarios|a que hora)\b/.test(t)) add('schedule');
  if (/\b(?:reservar|reserva|celebrar|organizar|hacer un cumple|hacer un cumpleanos)\b/.test(t)) add('reservation');
  if (/\b(?:cuanto cuesta|precio|precios|opciones|packs|pack)\b/.test(t)) add('pricing');

  return kinds.length ? kinds : ['unknown'];
}

export function birthdayQuestionKind(rawText = '') {
  return birthdayQuestionKinds(rawText)[0];
}

export function isBirthdayFollowup(rawText = '') {
  const t = normalize(rawText);
  if (!t) return false;
  return Boolean(
    /\b(?:nino|ninos|niño|niños|nina|ninas|niña|niñas|adulto|adultos|padre|padres|madre|madres|merienda|pack|opcion|opción|cumple|cumpleanos|cumpleaños|parque|menu|menú|horario|hora|peli|pelis|pelicula|película|peliculas|películas|recoger|recogida|celebrar|reserva|reservar)\b/.test(t) ||
    /\b(?:lunes|martes|miercoles|miércoles|jueves|viernes|sabado|sábado|domingo|hoy|manana|mañana)\b/.test(t)
  );
}

export function birthdayPackRows(cinemaConfig = {}) {
  return (cinemaConfig?.birthdays || []).map((pack, index) => ({
    number: index + 1,
    name: pack.name,
    pricePerChild: Number(pack.pricePerChild),
    items: [...(pack.items || [])]
  }));
}

export function birthdayOverviewText(cinemaConfig = {}) {
  const rows = birthdayPackRows(cinemaConfig);
  const combo1 = (cinemaConfig?.combos || []).find(item => normalize(item.name).includes('combo 1'));
  const combo1Text = combo1?.items?.length
    ? `Combo 1 (${combo1.items.join(' + ')})`
    : 'Combo 1 (cotufas/palomitas pequeñas + refresco pequeño)';
  const lines = ['Tenemos 3 opciones para cumpleaños:'];

  for (const row of rows) {
    let description;
    if (row.number === 1) description = 'entrada de cine';
    else if (row.number === 2) description = `entrada + ${combo1Text}`;
    else if (row.number === 3) description = `entrada + ${combo1Text} + merienda`;
    else description = row.name.replace(/^Pack\s*\d+\s*[·-]?\s*/i, '').trim();
    lines.push(`${row.number}) *${money(row.pricePerChild)} por niño* — ${description}`);
  }

  lines.push('');
  lines.push('El *Pack 3* lleva la merienda después de la película en el bar/cafetería junto al cine: nuggets, papas fritas y paninis.');
  lines.push(`El mínimo es de *${BIRTHDAY_POLICY.minChildren} niños*. Los adultos y lo que consuman se cobran aparte. La *tarta de fuera sí puede traerla*.`);
  lines.push(`La reserva se hace con al menos *${BIRTHDAY_POLICY.leadTimeDays} días* de antelación y se dejan *${BIRTHDAY_POLICY.depositEur}€ de señal* viniendo al cine.`);
  lines.push('');
  lines.push('Para mirarle uno necesito *fecha, película y número de niños*.');
  return lines.join('\n');
}

export function birthdayPackOptionsText(plan = {}, cinemaConfig = {}) {
  const rows = birthdayPackRows(cinemaConfig);
  const combo1 = (cinemaConfig?.combos || []).find(item => normalize(item.name).includes('combo 1'));
  const combo1Text = combo1?.items?.length
    ? `Combo 1 (${combo1.items.join(' + ')})`
    : 'Combo 1 (cotufas/palomitas pequeñas + refresco pequeño)';
  const children = Number(plan.children);
  const hasChildren = Number.isFinite(children) && children > 0;

  const lines = [hasChildren
    ? `Claro. Para *${children} niños*, estas son las 3 opciones:`
    : 'Claro. Estas son las 3 opciones de cumpleaños:'];

  for (const row of rows) {
    let description;
    if (row.number === 1) description = 'entrada de cine';
    else if (row.number === 2) description = `entrada + ${combo1Text}`;
    else if (row.number === 3) description = `entrada + ${combo1Text} + merienda`;
    else description = row.name || `Opción ${row.number}`;

    const total = hasChildren ? ` · *${money(row.pricePerChild * children)} total*` : '';
    const selected = Number(plan.pack) === row.number ? ' ← la que tiene elegida ahora' : '';
    lines.push(`${row.number}) *${money(row.pricePerChild)}/niño*${total} — ${description}${selected}`);
  }

  lines.push('');
  lines.push('Si quiere cambiar, responda simplemente *1, 2 o 3*.');
  return lines.join('\n');
}

// Intercepto sin contexto: la tarta de cumpleaños de fuera está permitida
// aunque el cliente pregunte en frío, sin flujo de cumpleaños activo.
// No captura comida de fuera general (eso sigue siendo norma de la casa).
export function outsideCakeAnswer(rawText = '') {
  const t = normalize(rawText);
  const cake = /\b(?:tarta|pastel|bizcocho)\b/.test(t);
  if (!cake) return null;
  const outside = /\b(?:de fuera|del exterior|de casa|propia|propio|comprada fuera|hecha en casa)\b/.test(t);
  const bring = /\b(?:puedo|podemos|se puede|dejan|dejar|permiten|permitido|traer|llevar|meter|entrar con|llevarla|traerla|llevarlo|traerlo)\b/.test(t);
  if (!outside && !bring) return null;
  return '🎂 Sí, puede traer la *tarta de fuera* para el cumpleaños sin problema.';
}

export function birthdayPolicyAnswer(kind, cinemaConfig = {}) {
  if (kind === 'maximum') {
    return `Máximo como tal no tenemos establecido. El mínimo para cumpleaños es de *${BIRTHDAY_POLICY.minChildren} niños*.`;
  }
  if (kind === 'minimum') {
    return `El mínimo para cumpleaños es de *${BIRTHDAY_POLICY.minChildren} niños*.`;
  }
  if (kind === 'adults') {
    return 'Los packs de cumpleaños son para los niños. Si los adultos quieren comer o pedir algo, se cobra aparte.';
  }
  if (kind === 'playground') {
    return 'No disponemos de parque ni zona de juegos. En el Pack 3 la merienda se hace después de la película en el bar/cafetería que está junto al cine.';
  }
  if (kind === 'meal_timing') {
    return 'La merienda del Pack 3 es *después de la película* y dura *toda la tarde*, en el bar/cafetería junto al cine. Sin prisa para recoger a los peques.';
  }
  if (kind === 'meal') {
    return 'La merienda del Pack 3 es después de la película, dura *toda la tarde* e incluye *nuggets, papas fritas y paninis*.';
  }
  if (kind === 'pickup') {
    return 'La merienda va después de la película. Para darle una hora de recogida cerrada prefiero que la confirme el personal, porque depende de la sesión elegida y de cómo se organice la merienda.';
  }
  if (kind === 'venue') {
    return 'La merienda del Pack 3 se hace después de la película en el bar/cafetería que está justo al lado del cine. No tenemos parque ni zona de juegos.';
  }
  if (kind === 'same_price_days') {
    return 'Sí. Los packs de cumpleaños mantienen el mismo precio por niño todos los días: *5 €, 8 € o 15 €* según la opción. Lo que cambia según la fecha es la película y el horario disponible.';
  }
  if (kind === 'cake') {
    return '🎂 Sí, puede traer la *tarta de fuera* para el cumpleaños sin problema.';
  }
  if (kind === 'decoration') {
    return 'Eso prefiero que se lo confirme el personal al reservar, para no darle una respuesta incorrecta sobre decoración. Se lo dejo anotado en la solicitud.';
  }
  if (kind === 'allergy') {
    return 'Gracias por avisar. Para alergias o intolerancias (por ejemplo, celiaquía) el personal tiene que confirmar qué opciones seguras pueden ofrecerle en la merienda; indíquelo al reservar y se lo revisan directamente. Su plan de cumpleaños queda como lo teníamos.';
  }
  if (kind === 'deposit') {
    return `Hay que dejar *${BIRTHDAY_POLICY.depositEur}€ de señal* viniendo al cine en persona, y la reserva se hace con al menos *${BIRTHDAY_POLICY.leadTimeDays} días* de antelación.`;
  }
  if (kind === 'how_to_book') {
    return `Para reservarlo: dígame *fecha, película, número de niños y opción* (5€, 8€ o 15€ por niño) y le paso la solicitud al personal para que confirmen disponibilidad. Después hay que venir al cine a dejar *${BIRTHDAY_POLICY.depositEur}€ de señal*, con al menos *${BIRTHDAY_POLICY.leadTimeDays} días* de antelación. El mínimo es de *${BIRTHDAY_POLICY.minChildren} niños* y la tarta de fuera sí puede traerla.`;
  }
  if (kind === 'reservation') {
    return `Para reservar un cumpleaños: mínimo *${BIRTHDAY_POLICY.minChildren} niños*, con al menos *${BIRTHDAY_POLICY.leadTimeDays} días* de antelación, y hay que venir al cine a dejar *${BIRTHDAY_POLICY.depositEur}€ de señal* de reserva.`;
  }
  if (kind === 'pricing') return birthdayOverviewText(cinemaConfig);
  return null;
}

export function mergeBirthdayPlan(current = {}, {
  children,
  adults,
  pack,
  dateKeys,
  dateLabel,
  movieKey,
  movieTitle,
  requestedMinutes
} = {}) {
  const next = {
    ...current,
    active: true,
    updatedAt: new Date().toISOString()
  };

  if (Number.isFinite(children)) next.children = Number(children);
  if (Number.isFinite(adults)) next.adults = Number(adults);
  if (Number.isFinite(pack)) next.pack = Number(pack);
  if (Array.isArray(dateKeys) && dateKeys.length) next.dateKeys = [...dateKeys];
  if (typeof dateLabel === 'string' && dateLabel) next.dateLabel = dateLabel;
  if (movieKey) next.movieKey = movieKey;
  if (movieTitle) next.movieTitle = movieTitle;
  if (Number.isFinite(requestedMinutes)) next.requestedMinutes = Number(requestedMinutes);

  return next;
}

export function birthdayPlanMissing(plan = {}) {
  const missing = [];
  if (!Number.isFinite(plan.children)) missing.push('children');
  if (!Array.isArray(plan.dateKeys) || !plan.dateKeys.length) missing.push('date');
  if (!plan.movieKey) missing.push('movie');
  return missing;
}

export function birthdayPlanPrompt(plan = {}) {
  const missing = birthdayPlanMissing(plan);
  if (missing.includes('children')) return '¿Cuántos niños serían?';
  if (missing.includes('date')) return '¿Para qué fecha sería?';
  if (missing.includes('movie')) return '¿Qué película les gustaría ver?';
  if (!Number.isFinite(plan.pack)) return '¿Qué opción queréis: 5 €, 8 € o 15 € por niño?';
  return null;
}

export function birthdayQuoteForPlan(plan = {}, cinemaConfig = {}) {
  const children = Number(plan.children);
  if (!Number.isFinite(children) || children <= 0) return null;

  const packs = birthdayPackRows(cinemaConfig);
  const selected = Number.isFinite(plan.pack)
    ? packs.filter(row => row.number === Number(plan.pack))
    : packs;

  if (!selected.length) return null;

  const lines = [];
  if (children < BIRTHDAY_POLICY.minChildren) {
    // No presupuestar 6 como si valiera: el mínimo es 7.
    lines.push(`Con *${children} niños* no llegaría al mínimo de cumpleaños, que es de *${BIRTHDAY_POLICY.minChildren} niños*.`);
    for (const row of selected) {
      lines.push(`Si pagaran el mínimo de ${BIRTHDAY_POLICY.minChildren}, la opción ${row.number} serían *${money(row.pricePerChild * BIRTHDAY_POLICY.minChildren)}* (${money(row.pricePerChild)}/niño).`);
    }
    lines.push('Si prefiere otra alternativa, se lo puede confirmar el personal al reservar.');
  } else {
    for (const row of selected) {
      lines.push(`Opción ${row.number}: *${money(row.pricePerChild * children)}* en total (${money(row.pricePerChild)}/niño).`);
    }
  }

  if (Number.isFinite(plan.adults) && plan.adults > 0) {
    lines.push(`Los ${plan.adults} adulto${plan.adults === 1 ? '' : 's'} van aparte del pack infantil: pagan su entrada según la tarifa de la sesión y lo que consuman; el importe exacto se lo confirma el personal al reservar.`);
  }

  return lines.join('\n');
}

/**
 * Películas aptas para un cumpleaños infantil.
 *
 * La cartelera de Kinetike solo cubre 1-2 semanas, así que un cumpleaños
 * suele preguntarse antes de que exista cartelera para esa fecha. Cuando
 * por fin se publica, hay que proponer primero lo infantil/familiar, no
 * la primera película que aparezca.
 */
export function birthdayMovieKidScore(movie = {}) {
  const rating = normalize(movie.ageRating || '');
  const genres = (movie.genres || []).map(genre => normalize(genre)).join(' ');
  let score = 0;
  if (/todos los publicos|^tp$/.test(rating)) score += 3;
  else {
    const age = Number(rating.match(/\d{1,2}/)?.[0]);
    if (Number.isFinite(age)) {
      if (age <= 7) score += 2;
      else if (age >= 16) score -= 4;
      else if (age >= 12) score -= 2;
    }
  }
  if (/\b(?:infantil|animacion|familiar)\b/.test(genres)) score += 3;
  if (/\b(?:aventura|comedia)\b/.test(genres)) score += 1;
  if (/\b(?:terror|thriller|suspense)\b/.test(genres)) score -= 3;
  return score;
}

export function isBirthdayKidFriendly(movie = {}) {
  return birthdayMovieKidScore(movie) >= 2;
}

/** Ordena entradas {movie, sessions}: infantiles primero, luego sesión más temprana. */
export function rankBirthdayMovieEntries(entries = []) {
  return [...entries].sort((a, b) => {
    const scoreDiff = birthdayMovieKidScore(b.movie) - birthdayMovieKidScore(a.movie);
    if (scoreDiff) return scoreDiff;
    const firstA = Math.min(...(a.sessions || []).map(session => new Date(session.startAt).getTime()), Infinity);
    const firstB = Math.min(...(b.sessions || []).map(session => new Date(session.startAt).getTime()), Infinity);
    return firstA - firstB;
  });
}

function dateKeyDiffDays(fromKey, toKey) {
  const from = Date.parse(`${fromKey}T12:00:00Z`);
  const to = Date.parse(`${toKey}T12:00:00Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  return Math.round((to - from) / 86400000);
}

/**
 * Decide si un aviso de cumpleaños ya puede proponerse.
 *
 * - Con película concreta: en cuanto tenga sesión ese día.
 * - Sin película: en cuanto haya una infantil/familiar ese día. Si la
 *   cartelera publicada solo trae pelis de adultos y aún faltan días,
 *   esperamos (puede entrar una infantil); a 4 días o menos proponemos
 *   lo mejor que haya antes que perder al cliente.
 * - Fecha pasada: el aviso caduca.
 */
export function evaluateBirthdayWatch(watch = {}, live = {}, { todayKey = null, dateKeyFor = null } = {}) {
  const targetKey = watch.dateKey;
  if (!targetKey || !todayKey || typeof dateKeyFor !== 'function') return { state: 'waiting', entries: [] };
  if (targetKey < todayKey) return { state: 'expired', entries: [] };

  const daySessions = (live.sessions || []).filter(session => dateKeyFor(session.startAt) === targetKey);
  const byMovie = new Map();
  for (const session of daySessions) {
    const movie = (live.movies || []).find(item => item.key === session.movieKey);
    if (!movie) continue;
    if (!byMovie.has(movie.key)) byMovie.set(movie.key, { movie, sessions: [] });
    byMovie.get(movie.key).sessions.push(session);
  }
  const entries = rankBirthdayMovieEntries([...byMovie.values()]);

  if (watch.movieKey) {
    const own = entries.filter(entry => entry.movie.key === watch.movieKey);
    return own.length ? { state: 'ready', entries: own } : { state: 'waiting', entries: [] };
  }
  if (!entries.length) return { state: 'waiting', entries: [] };
  if (entries.some(entry => isBirthdayKidFriendly(entry.movie))) return { state: 'ready', entries };
  const daysLeft = dateKeyDiffDays(todayKey, targetKey);
  if (daysLeft != null && daysLeft <= 4) return { state: 'ready', entries, noKidFriendly: true };
  return { state: 'waiting', entries: [] };
}

/** Clave de deduplicación: un aviso vivo por cliente + fecha + película. */
export function birthdayWatchKey(watch = {}) {
  return `${watch.phone || ''}|${watch.dateKey || ''}|${watch.movieKey || ''}`;
}
