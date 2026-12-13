// Respuestas seguras QA ronda 2 (2026-12-13).
// Regla: sin dato confirmado no se inventa; se responde lo que sí se sabe
// y se deriva a personal. Nunca fallback vacío ni responder otra cosa.
import { normalizeCasualQuery } from './whatsapp-intelligence.js';

const t = raw => normalizeCasualQuery(raw || '');

/** Alergias: prioridad máxima sobre precio/producto. */
export function detectAllergy(rawText) {
  const s = t(rawText);
  const hit = /\b(?:alergi\w*|celiac\w*|sin gluten|gluten|sin lactosa|lactosa|intoleran\w*|frutos secos|sin azucar|diabetic\w*)\b/.test(s);
  if (!hit) return null;
  const kind = /celiac|gluten/.test(s) ? 'gluten/celiaquía'
    : /lactosa/.test(s) ? 'lactosa'
    : /frutos secos/.test(s) ? 'frutos secos'
    : /azucar|diabetic/.test(s) ? 'azúcar'
    : 'alergias';
  return { kind };
}

export function allergyAnswer(rawText) {
  const a = detectAllergy(rawText);
  if (!a) return null;
  return `⚠️ Sobre *${a.kind}*: no me consta información de alérgenos verificada de las palomitas, el bar ni la merienda, y puede haber *contaminación cruzada* en la preparación. Por seguridad, no consuma nada hasta confirmarlo directamente con el personal del bar o del cine; ellos le dirán qué opciones son seguras en su caso.`;
}

/** Objetos perdidos: resumir lo ya dado, pedir solo lo que falta. */
export function parseLostProperty(rawText) {
  const s = t(rawText);
  const objects = ['gafas','cartera','movil','llaves','chaqueta','bolso','mochila','auriculares','paraguas','gorra','bufanda','guantes','reloj','pulsera','anillo','carnet','dni','tarjeta','juguete','peluche','biberon','chupete'];
  const object = objects.find(o => new RegExp(`\\b${o}\\b`).test(s)) || null;
  const room = s.match(/\bsala\s*([1-4])\b/)?.[1] || null;
  const when = /\bayer\b/.test(s) ? 'ayer' : /\bhoy\b/.test(s) ? 'hoy' : /\banteayer\b/.test(s) ? 'anteayer' : null;
  const time = s.match(/\b(\d{1,2})[:.](\d{2})\b/);
  const sessionTime = time ? `${time[1].padStart(2,'0')}:${time[2]}` : null;
  return { object, room, when, sessionTime };
}

export function lostPropertyAnswer(rawText) {
  const p = parseLostProperty(rawText);
  const known = [
    p.object ? `objeto: *${p.object}*` : '',
    p.room ? `sala *${p.room}*` : '',
    p.when ? `día: *${p.when}*` : '',
    p.sessionTime ? `sesión de las *${p.sessionTime}*` : ''
  ].filter(Boolean);
  const missing = [
    !p.object && 'qué objeto es',
    !p.room && 'la sala',
    !p.when && !p.sessionTime && 'el día y la hora de la sesión'
  ].filter(Boolean);
  const lines = ['🔎 Siento el despiste. Le paso el caso al personal para que lo comprueben en la sala y en objetos perdidos.'];
  if (known.length) lines.push(`Me quedo con lo que ya me ha dicho: ${known.join(' · ')}. No hace falta que lo repita.`);
  if (missing.length) lines.push(`Si lo recuerda, déjeme también: ${missing.join(', ')}.`);
  lines.push('Si aparece, el personal le confirmará dónde y cuándo recogerlo (normalmente en taquilla, en horario de apertura).');
  return lines.join('\n\n');
}

export function complaintAnswer(rawText) {
  const s = t(rawText);
  const hasRoom = /\bsala\s*[1-4]\b/.test(s);
  const hasSession = /\b\d{1,2}[:.]\d{2}\b|\bsesion de\b|\bpelicula\b|\bpeli\b/.test(s);
  const ask = !hasRoom || !hasSession
    ? `\n\nPara localizarlo, ¿me dice ${!hasRoom && !hasSession ? 'la sala y la sesión (película y hora)' : !hasRoom ? 'la sala' : 'la sesión (película y hora)'}?`
    : '';
  return `🙏 Le pido disculpas por la experiencia; no es lo que queremos ofrecer. Le paso su queja directamente al personal para que lo revisen y le respondan por aquí.${ask}\n\nSi lo desea, también puede pedir la *hoja de reclamaciones* en el propio cine.`;
}

export function babyAnswer(rawText) {
  const s = t(rawText);
  if (!/\b(?:bebe|biberon|chupete|meses)\b/.test(s)) return null;
  if (!/\b(?:bebe|biberon|meses|paga|gratis|entrada|llevar|meter|comida)\b/.test(s)) return null;
  return '👶 Con *3 años o menos no paga* entrada, así que su bebé entra gratis.\n\n🍼 El *biberón y la comida de bebé sí puede traerlos*; es la excepción a la norma de comida de fuera.\n\nSi viene con peques, las sesiones infantiles o la matinal del domingo a las 12:00 suelen ser lo más cómodo.';
}

export function reserveWithoutPayingAnswer(rawText) {
  const s = t(rawText);
  if (!/(?:reservar|apartar|guardar).{0,40}(?:sin pagar|pagar (?:alli|allí|en taquilla|al recoger|despues|después)|recoger en taquilla)|pagar al recoger|recoger.*pagar en taquilla/.test(s)) return null;
  return '🎟️ No me consta que se pueda reservar sin pagar para recoger en taquilla, y prefiero no prometerle unas butacas que luego no estén apartadas.\n\nLo seguro es comprar anticipado online o en taquilla. Si quiere, se lo confirma el personal por aquí antes de venir.';
}

export function giftCardAnswer(rawText) {
  const s = t(rawText);
  if (!/\b(?:tarjetas? regalo|bonos? regalo|vale regalo|cheque regalo|gift card)\b/.test(s)) return null;
  return '🎁 No me consta que tengamos tarjetas o bonos regalo a la venta, así que no quiero venderle algo que luego no exista.\n\nSe lo confirma el personal por aquí; si no hubiera, una alternativa es regalar las entradas ya compradas para una sesión concreta.';
}

export function barClosingAnswer(rawText) {
  const s = t(rawText);
  if (!/\bbar\b/.test(s) || !/\b(?:cierra|cierran|cierre|hasta que hora|horario)\b/.test(s)) return null;
  return '🍿 No me consta una hora fija de cierre del bar; suele depender de la última sesión del día.\n\nSe lo confirma el personal para el día que venga, para no darle una hora equivocada.';
}

export function adultBirthdayAnswer(rawText) {
  const s = t(rawText);
  if (!/\bcumple/.test(s)) return null;
  const adultAge = s.match(/\bcumplo\s+(\d{2})\b/) || s.match(/\bcumple\s+(\d{2})\s+anos\b/);
  const isAdult = /\b(?:cumpleanos de adultos|cumple de adultos|para adultos|somos adultos|mi cumpleanos|mi cumple|celebrar mi cumple|fiesta de adultos)\b/.test(s)
    || (adultAge && Number(adultAge[1]) >= 18);
  if (!isAdult) return null;
  return '🎂 Nuestros packs de cumpleaños son *infantiles* (niños con merienda), así que para un cumpleaños de adultos no le encaja ese formato.\n\nLa alternativa es tratarlo como *grupo o alquiler de sala*: se lo coordina el encargado según fecha, número de personas y película. Déjeme esos datos y le paso con el personal.';
}

export function emojiBirthdayAnswer(rawText) {
  const raw = String(rawText || '').trim();
  if (!raw) return null;
  const letters = raw.replace(/[^\p{L}\p{N}]/gu, '');
  if (letters) return null;
  if (/🎂|🎉|🥳|🎈/.test(raw)) {
    return '🎂 ¿Quiere información de *cumpleaños* en el cine? Tenemos packs infantiles con película y merienda. Dígame la fecha aproximada y cuántos niños serían, o pulse una opción.';
  }
  if (/^\?+$/.test(raw)) {
    return '¿En qué puedo ayudarle? Puedo mirar la cartelera y los horarios, precios, cumpleaños o pasarle con el personal.';
  }
  return null;
}

export function insultPriceAnswer(rawText) {
  const s = t(rawText);
  const insult = /\b(?:ladrones|robo|atraco|verguenza|carisimo|carisimos|una mierda|estafa|abusivos?)\b/.test(s);
  const price = /\b(?:precio|precios|entrada|entradas|cuesta|caro|caros|cara|caras)\b/.test(s);
  if (!insult || !price) return null;
  return 'Entiendo que le parezca caro y siento la molestia. Por si le ayuda a pagar menos:\n\n• *Miércoles y jueves · Día del Espectador: 5,00 €* (excepto festivos)\n• Menores de 7, estudiantes y pensionistas: *5,00 €*\n• Matinal del domingo a las 12:00: *5,00 €*\n• Con 3 años o menos: gratis\n\nLa entrada normal es 6,50 €. Si quiere, le miro qué sesión le saldría más barata.';
}

export function closingThanksAnswer(rawText) {
  const s = t(rawText).replace(/[!¡.]+$/g, '').trim();
  if (/^(?:vale gracias|gracias|muchas gracias|perfecto gracias|genial gracias)(?:,? eso es todo|,? nada mas)?$/.test(s) && /eso es todo|nada mas/.test(s)) {
    return '¡De nada! Gracias a usted por escribirnos. Que disfrute la película 🎬';
  }
  if (/^(?:eso es todo|nada mas|ya esta|ya está)$/.test(s)) {
    return 'Perfecto, aquí quedo para lo que necesite. ¡Hasta luego! 🎬';
  }
  return null;
}

/** Corrección de género: "perdón, de comedia" / "mejor infantil". */
export function genreCorrection(rawText) {
  const s = t(rawText);
  const genres = [
    ['comedia', /\bcomedia\b/], ['terror', /\b(?:terror|miedo)\b/],
    ['infantil', /\b(?:infantil|animacion|dibujos|para ninos)\b/],
    ['accion', /\baccion\b/], ['drama', /\bdrama\b/],
    ['romance', /\b(?:romance|romantica)\b/], ['aventura', /\baventura\b/],
    ['familiar', /\bfamiliar\b/], ['thriller', /\b(?:thriller|suspense)\b/]
  ];
  const correction = /^(?:perdon|perdona|mejor|no,? mejor|quiero decir|corrijo|en vez de eso|mejor que sea)\b/.test(s)
    || /\b(?:perdon|mejor)\b.{0,20}\b(?:de|una de)\b/.test(s);
  if (!correction) return null;
  const hit = genres.find(([, re]) => re.test(s));
  return hit ? hit[0] : null;
}

export function exitTimeQuestion(rawText) {
  const s = t(rawText);
  if (!/\b(?:a que hora salimos|a que hora salgo|cuando salimos|hora de salida|a que hora termina|cuando termina|a que hora acaba|cuando acaba|para coger el bus|para el bus|autobus|guagua)\b/.test(s)) return null;
  const m = s.match(/\b(?:empieza|comienza|sesion de las?|a las)\s*(\d{1,2})[:.](\d{2})\b/) || s.match(/\b(\d{1,2})[:.](\d{2})\b/);
  return { startMinutes: m ? Number(m[1]) * 60 + Number(m[2]) : null };
}

export function formatMinutesOfDay(minutes) {
  const m = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

export function exitTimeAnswer(rawText, { movieTitle = null, durationMin = null } = {}) {
  const q = exitTimeQuestion(rawText);
  if (!q) return null;
  if (durationMin && q.startMinutes != null) {
    const end = q.startMinutes + 15 + durationMin;
    return `⏱️ Estimación: la sesión de las *${formatMinutesOfDay(q.startMinutes)}*${movieTitle ? ` de *${movieTitle}*` : ''} (${durationMin} min de película + unos 15 min de anuncios previos) terminaría sobre las *${formatMinutesOfDay(end)}*.\n\nEs una estimación: los anuncios pueden variar unos minutos, téngalo en cuenta para el bus.`;
  }
  if (durationMin) {
    return `⏱️ *${movieTitle || 'La película'}* dura ${durationMin} min; sume unos 15 min de anuncios previos a la hora de la sesión y tendrá la hora de salida aproximada. ¿De qué sesión es, para calculárselo exacto?`;
  }
  return '⏱️ Para calcularlo necesito saber *qué película* es, porque depende de su duración. Cuente siempre unos *15 min de anuncios* antes de que empiece la película.\n\nDígame el título (y la hora de la sesión) y le digo a qué hora saldría aproximadamente.';
}

export function friendsGroupAnswer(rawText, { count = null, normalPrice = 6.5, groupPrice = 5 } = {}) {
  const s = t(rawText);
  if (!/\bamigos\b/.test(s)) return null;
  const n = count || Number(s.match(/\b(\d{1,3})\s+amigos\b/)?.[1]) || null;
  const day = /\bviernes\b/.test(s) ? 'un viernes' : /\bsabado\b/.test(s) ? 'un sábado' : /\bdomingo\b/.test(s) ? 'un domingo' : 'ese día';
  const orient = n ? `\n\nOrientativo, sin prometerlo: si se lo aplicaran, ${n} × ${groupPrice}€ = *${n * groupPrice}€*. A precio normal ${day} serían ${n} × ${normalPrice.toFixed(2).replace('.', ',')}€ = *${(n * normalPrice).toFixed(2).replace('.', ',')}€*. Miércoles/jueves (Día del Espectador) la entrada ya es 5,00 € para todos.` : '';
  return `👥 El precio de grupo de *5€ por persona* que tengo confirmado es para *grupos organizados y colegios*, cerrándolo con al menos una semana de antelación.\n\nPara ${n ? `${n} amigos` : 'un grupo de amigos'} ${day} no quiero prometerle ese precio sin que lo confirme el personal; le paso con ellos y se lo dejan claro.${orient}`;
}

export function familiaNumerosaNote(rawText) {
  if (!/\bfamilia numerosa\b/.test(t(rawText))) return '';
  return '\n\nℹ️ No me consta un descuento específico de *familia numerosa*; se aplican las tarifas por edad y día de arriba. Si quiere, se lo confirma el personal.';
}

export function soldOutAdvice() {
  return '🎟️ Si una sesión se agota, lo más seguro es comprar *anticipado online o en taquilla* en cuanto sepa la hora; el contador de butacas no siempre va en tiempo real.';
}
