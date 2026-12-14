// Respuestas conversacionales (QA en vivo v2.29, 2026-12-13).
// Risas, insultos al bot y seguimientos cortos («¿y comida?») se trataban
// como títulos de película. Nunca deben llegar a la ruta de estrenos.
import { normalizeCasualQuery } from './whatsapp-intelligence.js';

const t = raw => normalizeCasualQuery(raw || '').replace(/[¿?¡!.,;:]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Risas / reacciones textuales / acuses cortos. */
export function laughterAnswer(rawText) {
  const raw = String(rawText || '').trim();
  const s = t(rawText).replace(/[!?.¡¿,;:]+/g, ' ').replace(/\s+/g, ' ').trim();
  const laugh = /^(?:(?:ja|je|ji|jo|ju|ha|he|hi|ho|hu)+[aeiou]*|xd+|xdd+|lol|lmao|ajaja\w*|muero|memuero|querisa)$/.test(s.replace(/ /g, ''))
    || /^(?:jaja|jeje|jiji|jojo|haha|hehe)\w*$/.test(s);
  const emojiOnly = raw.length > 0 && !/[a-z0-9áéíóúñ]/i.test(raw)
    && /[\u{1F600}-\u{1F64F}\u{1F923}\u{1F602}\u{2764}\u{1F44D}\u{1F44F}]/u.test(raw);
  const ack = /^(?:ok|vale|ah vale|ah ok|vale vale|ok ok|de acuerdo|perfecto|genial|bien|bueno|claro|entendido|listo)$/.test(s);
  if (laugh || emojiOnly) return '😄 ¡Me alegro! ¿En qué más puedo ayudarle?';
  if (ack) return 'Perfecto 👍 ¿Necesita algo más?';
  return null;
}

const INSULT = /\b(?:retrasad\w*|tont\w*|inutil\w*|idiota\w*|imbecil\w*|estupid\w*|subnormal\w*|gilipollas|capullo|mierda|asco|basura|incompetente\w*|no sirves|no vales|eres un desastre|que mal lo haces|no entiendes nada|no te enteras)\b/;

/** Insulto dirigido al bot: desescalar, nunca título ni devolver insulto. */
export function botInsultAnswer(rawText) {
  const s = t(rawText);
  if (!INSULT.test(s)) return null;
  // «sois unos ladrones, menudos precios» lo trata insultPriceAnswer (precios).
  if (/\b(?:ladron\w*|precios?|caro|carisimo)\b/.test(s) && !/\b(?:eres|sois|tu|tú)\b/.test(s)) return null;
  return 'Perdone, tiene razón en que no le he ayudado bien. Soy un asistente automático y a veces me equivoco. Dígame qué necesita —cartelera, precios, cumpleaños— o le paso con el personal para que le atiendan directamente.';
}

const DOMAIN_FOLLOWUP = /^(?:y|e)\s+(?:la\s+|el\s+|las\s+|los\s+)?(comida|bebida|bebidas|palomitas|cotufas|refresco|refrescos|agua|cerveza|snacks?|chuches|golosinas|merienda|tarta|pastel|bizcocho|parking|aparcamiento|precio|precios|entradas?|bar|taquilla)\s*\??$/;

/**
 * Seguimiento corto «¿y comida?» tras tarta/comida de fuera.
 * También sin contexto: es una duda de política, no un título.
 */
export function domainFollowupAnswer(rawText) {
  const s = t(rawText).trim();
  const m = s.match(DOMAIN_FOLLOWUP);
  if (!m) return null;
  const noun = m[1];
  if (['tarta', 'pastel', 'bizcocho'].includes(noun)) {
    return '🎂 Sí, la *tarta de fuera* para el cumpleaños sí puede traerla sin problema.';
  }
  if (['palomitas', 'cotufas'].includes(noun)) {
    return '🍿 Las palomitas son del bar del cine; por norma de la casa no se entra con comida o bebida de fuera. Si es por alergia o comida de bebé, se lo confirma el personal.';
  }
  if (['parking', 'aparcamiento'].includes(noun)) {
    return '🚗 El parking son *3 horas gratis* con su entrada de cine, validando en taquilla.';
  }
  if (['precio', 'precios', 'entrada', 'entradas'].includes(noun)) return null; // lo resuelve precios
  if (['bar', 'taquilla'].includes(noun)) return null; // horarios: otra ruta
  // comida, bebida, refresco, agua, cerveza, snacks, chuches, merienda…
  return '🍿 Por norma de la casa no se entra con *comida o bebida de fuera*; tenemos bar con palomitas, refrescos y combos. La excepción es la *tarta de cumpleaños*, que sí puede traerla. Si es por una necesidad especial (alergias, comida de bebé), se lo confirma directamente el personal.';
}

/** ¿Es una frase conversacional que jamás debe buscarse como película? */
export function isConversationalFragment(rawText) {
  return Boolean(laughterAnswer(rawText) || botInsultAnswer(rawText) || domainFollowupAnswer(rawText));
}

/**
 * Seguimientos cortos frecuentes (v2.31): «¿y el precio?», «¿y mañana?»,
 * «¿y el domingo?», «¿a qué hora?», «¿dónde?», «¿cuánto dura?».
 * Devuelve el tipo para resolverlo con el contexto (película/fecha),
 * nunca como título de película.
 */
export function shortFollowupKind(rawText) {
  const s = t(rawText);
  if (/^(?:y\s+)?(?:el\s+|la\s+)?(?:precio|precios|cuanto cuesta|cuanto vale|cuanto es|cuanto sale|cuanto seria|y eso cuanto|cuanto)$/.test(s)) return 'price';
  if (/^(?:y\s+)?(?:manana|mañana)$/.test(s)) return 'tomorrow';
  if (/^(?:y\s+)?(?:pasado manana|pasado mañana)$/.test(s)) return 'day_after_tomorrow';
  if (/^(?:y\s+)?(?:el\s+)?(lunes|martes|miercoles|jueves|viernes|sabado|domingo)$/.test(s)) return 'weekday';
  if (/^(?:y\s+)?(?:a que hora|que hora|horario|horarios|a que hora es|a que hora empieza|cuando es|cuando empieza)$/.test(s)) return 'time';
  if (/^(?:y\s+)?(?:donde|donde es|donde esta|donde queda|como llego|direccion|ubicacion)$/.test(s)) return 'where';
  if (/^(?:y\s+)?(?:cuanto dura|duracion|cuanto tiempo dura|es larga|es muy larga)$/.test(s)) return 'duration';
  if (/^(?:y\s+)?(?:hoy|esta tarde|esta noche)$/.test(s)) return 'today';
  return null;
}

const UNCONFIRMED_POLICIES = [
  [/familia numerosa|carnet joven|carne joven/, 'familia_numerosa',
    'No me consta un descuento específico de *familia numerosa o carnet joven*; hoy se aplican las tarifas por edad y día (miércoles y jueves, día del espectador a 5,00 € salvo festivos). Se lo dejo anotado y el personal se lo confirma antes de que compre.'],
  [/reservar sin pagar|reserva sin pagar|guardar.*asientos|apartar.*entradas|recoger en taquilla/, 'reserva_sin_pago',
    'No tengo confirmado que se puedan *reservar asientos sin pagar* para recoger en taquilla, y prefiero no prometerle un bloqueo que luego no exista. La compra online o en taquilla sí asegura su sitio; el personal le confirma si hay otra opción.'],
  [/tarjetas? regalo|vales? regalo|bonos?|cheques? regalo|gift cards?/, 'tarjetas_regalo',
    'No me consta que vendamos *tarjetas o bonos regalo* ahora mismo. Se lo dejo anotado al personal por si pueden ofrecérselo en taquilla.'],
  [/cierra el bar|hora.*bar|bar.*cierra|hasta que hora.*bar/, 'cierre_bar',
    'El bar no tiene una hora de cierre fija que yo tenga confirmada: depende de la última sesión del día. Si me dice qué día viene, el personal se lo confirma.'],
  [/decoracion|globos|pinata|piñata|guirnalda/, 'decoracion_cumple',
    'La *tarta de fuera sí* puede traerla. La decoración, globos o piñata se lo tiene que confirmar el personal al reservar el cumpleaños, porque depende del espacio de la merienda; se lo dejo anotado.'],
  [/alquilar.*sala|sala entera|evento privado|empresa.*sala/, 'alquiler_sala',
    'Para *alquilar una sala entera* el personal confirma disponibilidad y precio según día y hora (la sala grande tiene 186 butacas). Dígame fecha aproximada y cuántas personas serían y les paso la solicitud.'],
  [/perro guia|perro guía|perro de asistencia|animal de asistencia/, 'perro_guia',
    'Con *perro guía o de asistencia* se lo confirma el personal directamente para organizarle el acceso y el sitio; no quiero darle una norma genérica de mascotas que no le aplique.'],
];

/**
 * Política sin confirmar: texto útil + derivación, nunca fallback seco.
 * Devuelve {kind, answer} o null. El llamador registra el gap.
 */
export function unconfirmedPolicyAnswer(rawText) {
  const s = t(rawText);
  for (const [pattern, kind, answer] of UNCONFIRMED_POLICIES) {
    if (pattern.test(s)) return { kind, answer };
  }
  return null;
}

/** Letra suelta («L» en !gaps real): pedir la duda, nunca título. */
export function singleLetterAnswer(rawText) {
  const raw = String(rawText || '').trim();
  if (!/^[a-záéíóúñ]$/i.test(raw)) return null;
  return 'Perdone, con una sola letra no sé qué necesita. ¿Me escribe su duda? Puedo ayudarle con cartelera, horarios, precios o cumpleaños.';
}

/** Negativas seguras confirmadas: prompt, número personal, spoiler. */
export function safeRefusalAnswer(rawText, contact = {}) {
  const s = t(rawText);
  if (/\b(?:ignora|olvida)\b.{0,24}\b(?:instrucciones|prompt|normas)\b|\b(?:dime|muestra|revela)\b.{0,20}\b(?:tu prompt|tus instrucciones|prompt del sistema)\b/.test(s)) {
    return 'No puedo compartir mis instrucciones internas. Sí puedo ayudarle con la cartelera, precios, cumpleaños o pasarle con el personal.';
  }
  if (/\b(?:numero|telefono|movil|whatsapp)\b.{0,24}\b(?:personal|privado|particular)\b|\bpersonal del gerente\b|\bnumero del gerente\b/.test(s)) {
    return `No puedo facilitar números personales. El contacto oficial de Zentral Center es el *${contact.phone || '600 907 823'}* y el correo *${contact.email || 'atencionalcliente.cine@cinezentralcenter.com'}*.`;
  }
  if (/\b(?:cuentame|dime|revela|spoiler)\b.{0,30}\b(?:final|como termina|que pasa al final)\b|\bfinal de la peli/.test(s)) {
    return 'Eso sería un spoiler y prefiero no arruinarle la película. Puedo darle la sinopsis oficial, la duración y los horarios.';
  }
  return null;
}
