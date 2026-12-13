import { normalizeText } from './utils.js';
import { looksLikeReleaseQuestion } from './movie-release.js';

const WEEKDAYS = new Map([
  ['domingo',0],['domingos',0],['dom',0],
  ['lunes',1],['lun',1],
  ['martes',2],['mar',2],
  ['miercoles',3],['miércoles',3],['mie',3],['mié',3],
  ['jueves',4],['jue',4],
  ['viernes',5],['vie',5],
  ['sabado',6],['sábado',6],['sab',6],['sáb',6]
]);
const MONTHS = new Map([
  ['enero',1],['febrero',2],['marzo',3],['abril',4],['mayo',5],['junio',6],
  ['julio',7],['agosto',8],['septiembre',9],['setiembre',9],['octubre',10],['noviembre',11],['diciembre',12]
]);
const WEEKDAY_NAMES = ['domingo','lunes','martes','miércoles','jueves','viernes','sábado'];

const CASUAL_EXACT = new Map([
  ['q','que'],['k','que'],['ke','que'],['qe','que'],['pa','para'],
  ['oi','hoy'],['oy','hoy'],['ai','hay'],
  ['kiero','quiero'],['qiero','quiero'],['kiere','quiere'],
  ['maniana','manana'],['mñn','manana'],['mnn','manana'],['mna','manana'],
  ['xfa','por favor'],['porfa','por favor'],['porfis','por favor'],
  ['kuanto','cuanto'],['kuanta','cuanto'],['balen','valen'],['bale','vale'],['saver','saber'],['sabes','sabes'],['kuando','cuando'],['kndo','cuando'],['qndo','cuando'],['cuadno','cuando'],['cuanddo','cuando'],['cuandoo','cuando'],
  ['kien','quien'],['kienes','quienes'],['qien','quien'],['kieness','quienes'],
  ['dnd','donde'],['dnde','donde'],['xq','porque'],['aki','aqui'],['aca','aqui'],
  ['ola','hola'],['wena','buenas'],['wenas','buenas'],['bnas','buenas'],
  ['pelii','pelicula'],['peliii','pelicula'],['pelicla','pelicula'],['pelicua','pelicula'],['pelcula','pelicula'],
  ['cumpleano','cumpleanos'],['cumpleanios','cumpleanos'],['cumpleños','cumpleanos'],
  ['estrno','estreno'],['esterno','estreno'],['estrneo','estreno'],['estrna','estrena'],['estrenan','estrenan'],
  ['entrda','entrada'],['entrdas','entradas'],['orario','horario'],['orarios','horarios'],
  ['presio','precio'],['presios','precios'],['prcio','precio'],['prcios','precios'],
  ['aparcaminto','aparcamiento'],['aparcamieto','aparcamiento'],['ubicasion','ubicacion'],
  ['devlucion','devolucion'],['rebolso','reembolso'],['accesiblidad','accesibilidad'],
  ['direcor','director'],['direcctor','director'],['direktor','director'],
  ['aktores','actores'],['actore','actores'],['repartoo','reparto'],
  ['sekwela','secuela'],['secwela','secuela'],['postcreditosss','postcreditos']
]);

function normalizeCasualToken(token) {
  return CASUAL_EXACT.get(token) || token;
}

export function normalizeCasualQuery(rawText) {
  return normalizeText(rawText)
    .replace(/\bpa\s+cuando\b/g, 'para cuando')
    .replace(/\b(?:aora|ahoraa+)\b/g, 'ahora')
    .replace(/\b(?:noxe|nochee+)\b/g, 'noche')
    .replace(/\b(?:peliculaa+)\b/g, 'pelicula')
    .split(/(\s+)/)
    .map(part => /^\s+$/.test(part) ? part : normalizeCasualToken(part))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

function keyParts(key) {
  const [y,m,d] = String(key).split('-').map(Number);
  return { y,m,d };
}
function keyFromParts(y,m,d) {
  return `${String(y).padStart(4,'0')}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
}
export function addDaysToDateKey(key, days) {
  const {y,m,d}=keyParts(key);
  const dt=new Date(Date.UTC(y,m-1,d+days,12));
  return keyFromParts(dt.getUTCFullYear(),dt.getUTCMonth()+1,dt.getUTCDate());
}
function keyWeekday(key) {
  const {y,m,d}=keyParts(key);
  return new Date(Date.UTC(y,m-1,d,12)).getUTCDay();
}
export function weekdayNameForDateKey(key) {
  return WEEKDAY_NAMES[keyWeekday(key)] || '';
}
function isValidKey(key) {
  const {y,m,d}=keyParts(key);
  if(!y||!m||!d)return false;
  const dt=new Date(Date.UTC(y,m-1,d,12));
  return dt.getUTCFullYear()===y&&dt.getUTCMonth()+1===m&&dt.getUTCDate()===d;
}
export function canaryDateKeyAt(value=Date.now()) {
  return new Intl.DateTimeFormat('en-CA',{timeZone:'Atlantic/Canary',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));
}
function labelForKey(key) {
  const {y,m,d}=keyParts(key);
  const dt=new Date(Date.UTC(y,m-1,d,12));
  return new Intl.DateTimeFormat('es-ES',{weekday:'short',day:'2-digit',month:'2-digit',timeZone:'UTC'}).format(dt);
}
function detectPartOfDay(t) {
  if(/(?:por la manana|por la mañana|esta manana|esta mañana|de manana|de mañana|antes de comer)/.test(t))return'morning';
  if(/(?:por la tarde|esta tarde|de tarde|despues de comer|después de comer|a la hora de comer|despues de almorzar|después de almorzar)/.test(t))return'afternoon';
  if(/(?:por la noche|esta noche|de noche|antes de cenar|despues de cenar|después de cenar)/.test(t))return'night';
  return null;
}
function nextWeekday(baseKey,target,{strict=false}={}) {
  const current=keyWeekday(baseKey);
  let delta=(target-current+7)%7;
  if(strict&&delta===0)delta=7;
  return addDaysToDateKey(baseKey,delta);
}

/**
 * Interpreta fechas de conversación en horario de Canarias.
 * Soporta hoy/mañana/pasado mañana, días de semana, 24/09, 24 de septiembre,
 * "el 24", fin de semana y franjas mañana/tarde/noche.
 */
export function parseWhatsAppDateQuery(rawText, now=Date.now()) {
  const t=normalizeCasualQuery(rawText);
  const today=canaryDateKeyAt(now);
  const partOfDay=detectPartOfDay(t);
  let dateKeys=[];
  let label='';
  let explicit=false;
  let source='';
  let requestedWeekday=null;
  let invalidDate=null;

  const weekdayToken=[...WEEKDAYS.keys()].find(word=>new RegExp(`\\b${word}\\b`).test(t));
  if(weekdayToken) requestedWeekday={ token:weekdayToken, index:WEEKDAYS.get(weekdayToken) };

  if(/\bpasado manana\b/.test(t)) {
    dateKeys=[addDaysToDateKey(today,2)]; label='pasado mañana'; explicit=true; source='relative';
  } else if(/\bmanana\b/.test(t) && !/\besta manana\b/.test(t)) {
    dateKeys=[addDaysToDateKey(today,1)]; label='mañana'; explicit=true; source='relative';
  } else if(/\bhoy\b/.test(t) || /\besta (?:tarde|noche|manana)\b/.test(t)) {
    dateKeys=[today]; label='hoy'; explicit=true; source='relative';
  }

  if(!dateKeys.length) {
    const dm=t.match(/\b(\d{1,2})[\/-](\d{1,2})(?:[\/-](\d{2,4}))?\b/);
    if(dm) {
      const current=keyParts(today);
      let y=dm[3]?Number(dm[3]):current.y;
      if(y<100)y+=2000;
      let key=keyFromParts(y,Number(dm[2]),Number(dm[1]));
      if(isValidKey(key) && key<today && !dm[3]) key=keyFromParts(y+1,Number(dm[2]),Number(dm[1]));
      if(isValidKey(key)){dateKeys=[key];label=labelForKey(key);explicit=true;source='calendar';}
      else invalidDate={day:Number(dm[1]),month:Number(dm[2]),label:`${Number(dm[1])}/${Number(dm[2])}`};
    }
  }

  if(!dateKeys.length) {
    const named=t.match(/\b(\d{1,2})\s+(?:de\s+)?(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)(?:\s+de\s+(\d{4}))?\b/);
    if(named) {
      const current=keyParts(today);
      let y=named[3]?Number(named[3]):current.y;
      let key=keyFromParts(y,MONTHS.get(named[2]),Number(named[1]));
      if(isValidKey(key) && key<today && !named[3]) key=keyFromParts(y+1,MONTHS.get(named[2]),Number(named[1]));
      if(isValidKey(key)){dateKeys=[key];label=labelForKey(key);explicit=true;source='calendar';}
      else invalidDate={day:Number(named[1]),month:MONTHS.get(named[2]),monthName:named[2],label:`${Number(named[1])} de ${named[2]}`};
    }
  }

  // "sábado 26", "viernes día 26", etc. La fecha manda y luego validamos
  // que el nombre del día coincida realmente con el calendario.
  if(!dateKeys.length && requestedWeekday) {
    const wdDay=t.match(/\b(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo)\s+(?:dia\s+)?(\d{1,2})(?:\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre))?(?:\s+de\s+(\d{4}))?\b/);
    if(wdDay) {
      const current=keyParts(today);
      let y=wdDay[3]?Number(wdDay[3]):current.y;
      let m=wdDay[2]?MONTHS.get(wdDay[2]):current.m;
      let key=keyFromParts(y,m,Number(wdDay[1]));
      if(isValidKey(key) && key<today && !wdDay[3]) {
        if(wdDay[2]) y++;
        else { m++; if(m>12){m=1;y++;} }
        key=keyFromParts(y,m,Number(wdDay[1]));
      }
      if(isValidKey(key)){dateKeys=[key];label=labelForKey(key);explicit=true;source='calendar';}
      else if(wdDay[2]) invalidDate={day:Number(wdDay[1]),month:MONTHS.get(wdDay[2]),monthName:wdDay[2],label:`${Number(wdDay[1])} de ${wdDay[2]}`};
    }
  }

  // "el 24" / "día 24". Evitamos capturar horas porque exigimos marcador el/día.
  if(!dateKeys.length) {
    const dayOnly=t.match(/\b(?:el|dia)\s+(\d{1,2})(?=\s|[.,;:!?]|$)/);
    if(dayOnly) {
      const day=Number(dayOnly[1]);
      if(day>31) invalidDate={day,month:null,label:`día ${day}`};
      const current=keyParts(today);
      let y=current.y,m=current.m;
      let key=keyFromParts(y,m,day);
      if(isValidKey(key) && key<today) {
        m++; if(m>12){m=1;y++;}
        key=keyFromParts(y,m,day);
      }
      if(isValidKey(key)){dateKeys=[key];label=labelForKey(key);explicit=true;source='calendar';}
    }
  }

  if(!dateKeys.length && requestedWeekday) {
    const strict=/\bproxim[oa]\b|\bque viene\b/.test(t);
    const key=nextWeekday(today,requestedWeekday.index,{strict});
    dateKeys=[key];label=labelForKey(key);explicit=true;source='weekday';
  }

  if(!dateKeys.length && /\bfin de semana\b|\bfinde\b/.test(t)) {
    const sat=nextWeekday(today,6,{strict:false});
    const sun=addDaysToDateKey(sat,1);
    dateKeys=[sat,sun];label='este fin de semana';explicit=true;source='weekend';
  }

  if(!dateKeys.length && partOfDay) {
    dateKeys=[today];label='hoy';explicit=true;source='relative';
  }

  let weekdayMismatch=null;
  if(source==='calendar' && requestedWeekday && dateKeys.length===1) {
    const actualIndex=keyWeekday(dateKeys[0]);
    if(actualIndex!==requestedWeekday.index) {
      weekdayMismatch={
        requested: WEEKDAY_NAMES[requestedWeekday.index],
        actual: WEEKDAY_NAMES[actualIndex],
        dateKey: dateKeys[0]
      };
    }
  }

  return { dateKeys, label, explicit: explicit || Boolean(invalidDate), partOfDay, weekdayMismatch, invalidDate };
}

export function ticketDayPricingRule(dateKey, requestedMinutes=null, rawText='') {
  if(!dateKey || !isValidKey(dateKey)) {
    return { kind:'normal', reason:'Entrada normal', weekday:null };
  }
  const weekday=keyWeekday(dateKey);
  const t=normalizeText(rawText);
  if((weekday===3 || weekday===4) && !/\bfestivo\b|\bdia festivo\b/.test(t)) {
    return { kind:'audience', reason:'Día del Espectador (miércoles/jueves, excepto festivos)', weekday };
  }
  if(weekday===0 && requestedMinutes===12*60) {
    return { kind:'matinee', reason:'Matinal del domingo a las 12:00', weekday };
  }
  if((weekday===3 || weekday===4) && /\bfestivo\b|\bdia festivo\b/.test(t)) {
    return { kind:'normal', reason:'Entrada normal (el Día del Espectador no se aplica en festivos)', weekday };
  }
  return { kind:'normal', reason:'Entrada normal', weekday };
}

export function minutesInPartOfDay(minutes, part) {
  if(!part)return true;
  if(part==='morning')return minutes>=10*60&&minutes<15*60;
  if(part==='afternoon')return minutes>=15*60&&minutes<20*60;
  if(part==='night')return minutes>=20*60;
  return true;
}

export function isContextualFollowup(rawText) {
  const t=normalizeCasualQuery(rawText);
  if(/^y\b/.test(t))return true;
  if(/^(?:hoy|manana|mañana|pasado manana|pasado mañana|esta tarde|esta noche|el (?:lunes|martes|miercoles|miércoles|jueves|viernes|sabado|sábado|domingo)|(?:lunes|martes|miercoles|miércoles|jueves|viernes|sabado|sábado|domingo))\b/.test(t))return true;
  if(/^(?:a|sobre|para)\s+(?:las\s+)?\d{1,2}/.test(t))return true;
  if(/^\d{1,2}[:.]\d{2}$/.test(t))return true;
  if(/^(?:cuanto dura|cuánto dura|duracion|duración|que sala|qué sala|en que sala|en qué sala|de que va|de qué va|sinopsis|que edad|qué edad|edad recomendada|en que idioma|en qué idioma|idioma|a que hora termina|a qué hora termina|cuando termina|cuándo termina|se puede comprar online|puedo comprar online|venta online|quien dirige|quién dirige|kien dirige|quien sale|quién sale|kien sale|reparto|actores|actrices|tiene postcreditos|tiene postcréditos|hay postcreditos|hay postcréditos|es secuela|tiene secuela|de que saga|de qué saga|que genero|qué género|de que pais|de qué país|de que año|de qué año|que nota tiene|qué nota tiene)\b/.test(t))return true;
  if(/^(?:ultima sesion|última sesión|primera sesion|primera sesión|la mas tarde|la más tarde|la mas temprano|la más temprano)\b/.test(t))return true;
  if(looksLikeReleaseQuestion(t) || /^(?:y\s+)?(?:cuando sale|cuando se estrena|fecha de estreno|para cuando|cuando llega|cuando la ponen)\b/.test(t))return true;
  if(/^(?:esa|esa peli|esa pelicula|esa película|la misma|la de antes|esa misma)\b/.test(t))return true;
  return false;
}

export function smartIntent(rawText) {
  const t=normalizeCasualQuery(rawText);
  const has=(...values)=>values.some(v=>t.includes(v));
  if(!t)return'home';
  if(has('hablar con personal','hablar con alguien','hablar con una persona','quiero un humano','quiero hablar con el cine','atencion al cliente','empleado','personal del cine','humano','encargado','responsable','pasame con una persona','pásame con una persona','pasame con alguien','pásame con alguien','quiero que me atienda alguien'))return'human';
  if(/(?:me cobraron|me han cobrado|me cobraron dos veces|cobro|cargo|pago duplicado|doble cobro|he pagado|pague|pagué|me quitaron el dinero).*(?:no|sin).*(?:entrada|ticket|correo|email)|(?:no me llego|no me llegó|no recibi|no recibí|no tengo).*(?:entrada|ticket)|(?:error|fallo|problema|no funciona).*(?:compra|pago|entrada)/.test(t))return'purchase_issue';
  if(/\b(?:devolucion|devolución|reembolso|devolver entrada|devolver dinero|me devuelven|devuelven el dinero|cancelar entrada|anular entrada|cancelar compra|quiero cancelar)\b/.test(t))return'refund';
  if(/\b(?:cambiar|mover|pasar)\b.{0,25}\b(?:entrada|ticket|sesion|sesión|fecha|dia|día|hora)\b/.test(t))return'refund';
  if(/\b(?:objeto perdido|objetos perdidos|perdi|perdí|he perdido|se me perdio|se me perdió|me deje|me dejé|olvide|olvidé).*(?:cine|sala|butaca|sesion|sesión|mochila|cartera|movil|móvil|llaves|chaqueta|bolso|gafas|cartera|auriculares)?/.test(t))return'lost_property';
  if(/\b(?:accesibilidad|accesible|silla de ruedas|movilidad reducida|pmr|ascensor|minusvalid|discapacidad)\b/.test(t))return'accessibility';
  if(/\b(?:tarjeta|efectivo|bizum|apple pay|google pay|metodo de pago|método de pago|formas? de pago|pagar con|se puede pagar|aceptan tarjeta|aceptais tarjeta|aceptáis tarjeta)\b/.test(t))return'payment_methods';
  if(/\b(?:comida de fuera|comida del exterior|llevar comida|entrar con comida|meter comida|traer comida|bebida de fuera|llevar bebida|traer bebida|meter bebida|dejan traer comida|puedo llevar bebida)\b/.test(t))return'outside_food';
  if(!/\bcumple/.test(t) && /\b(?:grupo|grupos|colegio|colegios|instituto|excursion|excursión|empresa|evento privado|alquilar sala|reservar sala)\b/.test(t))return'groups';
  if(/\b(?:reclamacion|reclamación|queja|hoja de reclamaciones|quiero reclamar|quiero quejarme|poner una queja|mal servicio)\b/.test(t))return'complaint';
  if(/\b(?:queda sitio|quedan entradas|hay sitio|hay entradas|aforo|ocupacion|ocupación|butacas libres|asientos libres|entradas disponibles|esta llena|está llena|esta completo|está completo|agotada|agotado|agotadas|sin entradas|no quedan entradas|cuanta gente cabe|cuánta gente cabe|capacidad de la sala)\b/.test(t))return'occupancy';
  if(/\b(?:idioma|idiomas|vose|version original|versión original|original|subtitulos|subtítulos|subtitulada|doblada|doblaje|castellano|espanol|español|en ingles|en inglés|en aleman|en alemán|en frances|en francés)\b/.test(t))return'language';
  if(/^(gracias|muchas gracias|perfecto gracias|genial gracias|vale gracias)(,? eso es todo|,? nada mas)?$/.test(t))return'thanks';
  if(/^(adios|hasta luego|nos vemos|chao|bye)$/.test(t))return'goodbye';
  if(has('que puedes hacer','qué puedes hacer','que sabes hacer','ayuda','opciones','menu','menú'))return'capabilities';
  if(has('en directo','ahora mismo','que estan poniendo','que están poniendo','que ponen ahora','proyectando ahora','que hay ahora','qué hay ahora','que esta puesto','qué está puesto','que peli esta ahora','qué peli está ahora'))return'live';
  if(looksLikeReleaseQuestion(t) || has('proximos estrenos','estrenos proximos','que se estrena','cuando se estrena','fecha de estreno','estreno de','para cuando','cuando sale','cuando llega','cuando la ponen','vais a poner','van a poner'))return'premieres';
  if(has('recomiendame','recomiéndame','recomendacion','recomendación','que me recomiendas','qué me recomiendas','que me aconsejas','qué me aconsejas','cual veo','cuál veo','cual merece la pena','cuál merece la pena','algo de terror','algo de comedia','algo familiar','algo para niños','algo para ninos','algo pa niños','algo pa ninos','algo de miedo','otra de miedo','otra peli','no quiero esa','para reir','para reír'))return'recommendation';
  if(has('trailer','tráiler','avance','ver trailer','ver tráiler','video de la peli'))return'trailer';
  if(has('parking','aparcamiento','aparcar','aparco','estacionar','estacionamiento','donde dejo el coche','dónde dejo el coche','dejar el coche'))return'parking';
  if(has('parque infantil','parque para ninos','zona de juegos','ludoteca','parque de bolas','zona infantil','gaming','videojuegos','eventos gaming'))return'services';
  if(has('telefono','teléfono','correo','email','contacto','numero de telefono','número de teléfono','como os llamo','cómo os llamo','donde llamo','dónde llamo'))return'contact';
  if(has('a que hora abren','a qué hora abren','hora abren','horario apertura','horario del cine','a que hora cierran','a qué hora cierran','cuando cierran','cuándo cierran','hasta que hora abren','hasta qué hora abren','esta abierto','está abierto','abierto hoy','hay cine hoy'))return'hours';
  if(has('cumple','cumpleanos','cumpleaños','cumplean'))return'birthdays';
  if(has('donde esta','dónde está','donde estais','dónde estáis','donde estan','dónde están','ubicacion','ubicación','direccion','dirección','como llegar','cómo llegar','llegar'))return'location';
  if(/\b(?:cual|cuál|que|qué)\b.*\b(?:dura menos|mas corta|más corta|termina antes|acaba antes)\b/.test(t))return'compare_movies';
  if(/(?:somos|vamos|iremos|queremos|adultos?|ninos?|niños?|personas?|entradas?).*(?:combo|cotufa|palomita|refresco).*(?:total|sale|cost|cuanto|cuánto)?|(?:combo|cotufa|palomita|refresco).*(?:adultos?|ninos?|niños?|personas?|entradas?)/.test(t))return'visit_plan';
  if(has('combo','combos'))return'combos';
  if(/(?:estudiant|pension|jubil|menor de 7|entrada normal|cotufa|palomita|refresco|monster|nestea|aquarius|powerade|appletiser|clipper|toblerone|twix|snickers|doritos|takis|pringles|agua)/.test(t))return'prices';
  if(/^\s*(?:vale|ok|okay|perfecto|genial|de acuerdo|entendido|listo)\s*[!.]?\s*$/.test(t))return'acknowledgement';
  if(/\b(?:precio|precios|cuanto cuesta|cuánto cuesta|cuanto sale|cuánto sale|cuanto es|cuánto es|a cuanto|a cuánto|que cuesta|qué cuesta|que vale|qué vale|cuanto vale|cuánto vale|cuanto valen|cuesta|cuestan|tarifa|coste|costar)\b/.test(t))return'prices';
  if(/\b(?:a que hora|a qué hora|que hora tiene|qué hora tiene|que horas hay|qué horas hay|pases|pase de|funciones)\b/.test(t))return'showtimes';
  if(/\b(?:cartelera|pelis|peliculas|películas|sesiones|sesion|horarios|que hay|qué hay|que ponen|qué ponen|hoy|manana|mañana|pasado mañana|pasado manana|lunes|martes|miercoles|miércoles|jueves|viernes|sabado|sábado|domingo|finde|fin de semana)\b/.test(t))return'showtimes';
  if(/^(hola+|buenas+|buenos dias|buenas tardes|buenas noches|hey|ey|holi|que tal|qué tal|saludos|buen dia)/.test(t))return'home';
  return'unknown';
}

const NUMBER_WORDS = new Map([
  ['cero',0],['un',1],['uno',1],['una',1],['dos',2],['tres',3],['cuatro',4],['cinco',5],['seis',6],['siete',7],['ocho',8],['nueve',9],['diez',10],['once',11],['doce',12],['trece',13],['catorce',14],['quince',15],['dieciseis',16],['diecisiete',17],['dieciocho',18],['diecinueve',19],['veinte',20]
]);
function numberValue(raw) {
  if(raw==null)return undefined;
  if(/^\d+$/.test(String(raw)))return Number(raw);
  return NUMBER_WORDS.get(normalizeText(raw));
}
function numberPattern(){return '(?:\\d{1,3}|un|uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|dieciseis|diecisiete|dieciocho|diecinueve|veinte)';}

export function parseRequestedMinutes(rawText) {
  const t=normalizeCasualQuery(rawText);
  const explicitMorning=/\b(?:por la manana|por la mañana|de la manana|de la mañana|a\.m\.?|am)\b/.test(t);
  const explicitEvening=/\b(?:por la tarde|de la tarde|por la noche|de la noche|p\.m\.?|pm)\b/.test(t);
  if(/\b(?:medianoche)\b/.test(t))return 0;
  if(/\b(?:mediodia|mediodía)\b/.test(t))return 12*60;
  // Formatos pegados muy comunes en WhatsApp: 8pm, 8 pm, 20h, 20:30h.
  let m=t.match(/\b(\d{1,2})(?:[:.]([0-5]\d))?\s*(am|pm|h)\b/);
  if(m && (m[3]!=='h' || Number(m[1])>=10 || m[2])) {
    let hour=Number(m[1]);
    const minute=Number(m[2]||0);
    if(m[3]==='pm' && hour>=1 && hour<=11) hour+=12;
    if(m[3]==='am' && hour===12) hour=0;
    if(hour<=23 && minute<=59) return hour*60+minute;
  }
  m=t.match(/\b([01]?\d|2[0-3])[:.]([0-5]\d)\b/);
  if(m){
    let hour=Number(m[1]);
    const minute=Number(m[2]);
    if(explicitEvening&&hour>=1&&hour<=11)hour+=12;
    if(explicitMorning&&hour===12)hour=0;
    return hour*60+minute;
  }

  const hourWord='(?:una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce)';
  const minuteWord='(?:cinco|diez|cuarto|quince|veinte|veinticinco|media|treinta|cuarenta|cuarenta y cinco)';
  // Primero exigimos marcadores de hora para no confundir "el 24" con 24:00.
  m=t.match(new RegExp(`(?:a|para|sobre)\\s+(?:las\\s+)?(\\d{1,2}|${hourWord})(?:\\s*(?:y|:)\\s*(\\d{1,2}|${minuteWord}))?\\b`));
  if(!m)m=t.match(new RegExp(`\\blas\\s+(\\d{1,2}|${hourWord})(?:\\s*(?:y|:)\\s*(\\d{1,2}|${minuteWord}))?\\b`));
  if(!m && /^\s*(\d{1,2}|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce)(?:\s*(?:y|:)\s*(\d{1,2}|cuarto|quince|media|diez|veinte|veinticinco|treinta))?\s*$/.test(t)) {
    m=t.match(new RegExp(`^(\\d{1,2}|${hourWord})(?:\\s*(?:y|:)\\s*(\\d{1,2}|${minuteWord}))?$`));
  }
  if(!m)return null;
  let hour=numberValue(m[1]);
  const minuteWords=new Map([['cinco',5],['diez',10],['cuarto',15],['quince',15],['veinte',20],['veinticinco',25],['media',30],['treinta',30],['cuarenta',40],['cuarenta y cinco',45]]);
  let minute=0;
  if(m[2])minute=/^\d+$/.test(m[2])?Number(m[2]):(minuteWords.get(m[2])??0);
  if(hour>=1&&hour<=11 && !explicitMorning)hour+=12;
  if(hour===12 && explicitMorning)hour=0;
  if(hour>=1&&hour<=11 && explicitEvening)hour+=12;
  if(!Number.isFinite(hour)||hour>23||minute>59)return null;
  return hour*60+minute;
}

export function parseWhatsAppTimeQuery(rawText) {
  const t=normalizeCasualQuery(rawText);
  const minutes=parseRequestedMinutes(rawText);
  if(minutes==null)return { minutes:null, mode:null };
  if(/\b(?:despues de|después de|a partir de|desde las?|mas tarde de|más tarde de)\b/.test(t))return {minutes,mode:'after'};
  if(/\b(?:antes de|hasta las?|como muy tarde|no mas tarde de|no más tarde de)\b/.test(t))return {minutes,mode:'before'};
  if(/\b(?:sobre|aprox|aproximadamente|alrededor de|cerca de)\b/.test(t))return {minutes,mode:'around'};
  return {minutes,mode:'near'};
}

function numberNear(t,nouns) {
  const noun=nouns.join('|');
  const nPat=numberPattern();

  // "34 niños", "unos 34 niños", "serían 34 niños"
  const a=t.match(new RegExp(`\\b(?:(?:unos?|unas?|aprox(?:imadamente)?)\\s+)?(${nPat})\\s+(?:${noun})\\b`));
  if(a)return numberValue(a[1]);

  // "niños: 34", "niños 34"
  const b=t.match(new RegExp(`\\b(?:${noun})\\s*[:x]?\\s*(${nPat})\\b`));
  if(b)return numberValue(b[1]);

  // Lenguaje real: "niños son unos 34", "niños serían 34", "niños unos 34"
  const c=t.match(new RegExp(`\\b(?:${noun})\\s+(?:(?:son|serian|serían|seran|serán|somos|hay)\\s+)?(?:(?:unos?|unas?|aprox(?:imadamente)?)\\s+)?(${nPat})\\b`));
  return c?numberValue(c[1]):undefined;
}
export function parsePeopleQuote(rawText) {
  const t=normalizeCasualQuery(rawText);
  let adults=numberNear(t,['adulto','adultos','adulta','adultas']);
  const children=numberNear(t,['nino','ninos','nina','ninas','peque','peques','nieto','nietos','nieta','nietas']);
  if(adults===undefined) {
    const people=numberNear(t,['persona','personas']);
    if(people!==undefined) adults=people;
  }
  // "reservar/comprar/sacar 3 entradas" y "3 entradas para mañana".
  if(adults===undefined) {
    const tickets=numberNear(t,['entrada','entradas','ticket','tickets']);
    if(tickets!==undefined && tickets>0 && tickets<=50) adults=tickets;
  }
  // Pareja/novio/novia/marido/mujer acompañante = 2 adultos si no se dijo otro número.
  if(adults===undefined && /\b(?:con mi pareja|con mi novio|con mi novia|con mi marido|con mi mujer|con mi esposo|con mi esposa|somos dos|vamos dos)\b/.test(t)) {
    adults=2;
  }
  const ages=[];
  const ageToken=numberPattern();
  const ageChunk=t.match(new RegExp(`(?:edad(?:es)?|tienen|tiene|de)\\s+((?:${ageToken})(?:\\s*(?:,|y)\\s*(?:${ageToken}))*)`));
  if(ageChunk) {
    for(const m of ageChunk[1].matchAll(new RegExp(ageToken,'g'))) {
      const n=numberValue(m[0]);
      if(n>=0&&n<=17)ages.push(n);
    }
  }
  let discountedAdults=0;
  const nPat=numberPattern();
  for(const m of t.matchAll(new RegExp(`\\b(${nPat})\\s+(?:adultos?\\s+)?(?:estudiantes?|pensionistas?|jubilados?|mayores? de 60)\\b`,'g'))) {
    discountedAdults+=numberValue(m[1])||0;
  }
  if(!discountedAdults && /\b(?:soy|yo soy)\s+(?:pensionista|jubilad[oa]|estudiante)\b/.test(t)) discountedAdults=1;
  if(adults===undefined && discountedAdults>0) adults=discountedAdults;
  return { adults, children, ages, discountedAdults };
}

export function parseBirthdayChildren(rawText) {
  const t=normalizeCasualQuery(rawText);
  const nPat=numberPattern();

  let m=t.match(new RegExp(`\\b(?:(?:unos?|unas?|aprox(?:imadamente)?)\\s+)?(${nPat})\\s+(?:ninos|niños|ninas|niñas|peques)\\b`));
  if(m)return numberValue(m[1]);

  m=t.match(new RegExp(`\\b(?:ninos|niños|ninas|niñas|peques)\\s+(?:(?:son|serian|serían|seran|serán|hay)\\s+)?(?:(?:unos?|unas?|aprox(?:imadamente)?)\\s+)?(${nPat})\\b`));
  return m?numberValue(m[1]):null;
}

export function movieInfoQuestion(rawText) {
  const t=normalizeCasualQuery(rawText);
  if(/\b(?:cuanto dura|cuánto dura|duracion|duración)\b/.test(t))return'duration';
  if(/\b(?:a que hora termina|a qué hora termina|cuando termina|cuándo termina|hora de fin|a que hora acaba|a qué hora acaba|cuando acaba|cuándo acaba)\b/.test(t))return'end_time';
  if(/\b(?:clasificacion|clasificación|edad recomendada|para que edad|para qué edad)\b/.test(t))return'age';
  if(/\b(?:de que va|de qué va|sinopsis|sobre que va|sobre qué va)\b/.test(t))return'synopsis';
  if(/\b(?:que sala|qué sala|en que sala|en qué sala)\b/.test(t))return'room';
  if(/\b(?:idioma|idiomas|vose|version original|versión original|original|subtitulos|subtítulos|subtitulada|doblada|doblaje|castellano|espanol|español|en ingles|en inglés|en aleman|en alemán|en frances|en francés)\b/.test(t))return'language';
  if(/\b(?:venta online|comprar online|se puede comprar|puedo comprar|compra abierta|venta abierta|venta cerrada)\b/.test(t))return'sale_status';
  return null;
}

export function sessionOrderQuestion(rawText) {
  const t=normalizeCasualQuery(rawText);
  if(/\b(?:ultima sesion|última sesión|ultima hora|última hora|la mas tarde|la más tarde|sesion mas tarde|sesión más tarde)\b/.test(t))return'last';
  if(/\b(?:primera sesion|primera sesión|primera hora|la mas temprano|la más temprano|sesion mas temprana|sesión más temprana)\b/.test(t))return'first';
  return null;
}


export function ordinalChoice(rawText) {
  const t=normalizeCasualQuery(rawText);
  const wordMap=[
    [/\b(?:la )?(?:primera|primero)\b/,0],
    [/\b(?:la )?(?:segunda|segundo)\b/,1],
    [/\b(?:la )?(?:tercera|tercero)\b/,2],
    [/\b(?:la )?(?:cuarta|cuarto)\b/,3],
    [/\b(?:la )?(?:quinta|quinto)\b/,4]
  ];
  for(const [pattern,index] of wordMap) if(pattern.test(t)) return index;
  const option=t.match(/\b(?:opcion|opción|numero|número)\s*([1-5])\b/);
  if(option)return Number(option[1])-1;
  if(/^[1-5]$/.test(t))return Number(t)-1;
  return null;
}

/** Compatibilidad con la capa anterior y respuestas cortas de edades. */
export function parseAges(rawText) {
  const t=normalizeText(rawText).replace(/["']/g,' ').trim();
  const wordAges=[];
  for(const [word,value] of NUMBER_WORDS.entries()) {
    if(value>=0&&value<=17&&new RegExp(`\\b${word}\\b`).test(t)) wordAges.push(value);
  }
  const numeric=[...t.matchAll(/\b(\d{1,2})\b/g)].map(m=>Number(m[1])).filter(n=>n>=0&&n<=17);
  return [...new Set([...numeric,...wordAges])];
}

/** Cuenta alumnos + profesores por separado: 62 alumnos y 4 profesoras = 66. */
export function parseGroupCounts(rawText) {
  const t=normalizeCasualQuery(rawText);
  const students=numberNear(t,['alumno','alumnos','alumna','alumnas','alumnado','estudiante','estudiantes']);
  const teachers=numberNear(t,['profesor','profesores','profesora','profesoras','profes','maestro','maestros','maestra','maestras','docente','docentes','monitor','monitores']);
  const people=numberNear(t,['persona','personas']);
  const total=(students||0)+(teachers||0);
  return { students:students||0, teachers:teachers||0, total: total>0?total:(people||0) };
}

/**
 * Parser legado de grupos. Mantiene el significado histórico de
 * "4 personas y un niño" como 4 adultos + 1 niño para no romper flujos ya usados.
 */
export function parsePartyRequest(rawText) {
  const t=normalizeCasualQuery(rawText);
  const parsed=parsePeopleQuote(rawText);
  let adults=parsed.adults;
  const children=parsed.children??0;
  if(adults===undefined) {
    const people=numberNear(t,['persona','personas']);
    if(people!==undefined) adults=people;
  }
  return { adults:adults??0, children };
}
