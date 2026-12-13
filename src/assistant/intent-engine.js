import { normalizeCasualQuery, smartIntent } from '../whatsapp-intelligence.js';
import { looksLikeReleaseQuestion, looksLikeBareMovieTitle } from '../movie-release.js';

// The engine is intentionally data-driven: adding language variants does not require
// inserting another branch in a 200-line if/else chain.
const RULES = [
  { intent:'human', confidence:.99, patterns:[/\b(?:humano|empleado|encargado|responsable|personal del cine|atencion al cliente|una persona)\b/, /\b(?:hablar|pasame|pásame|comunicarme)\b.{0,20}\b(?:alguien|persona|personal)\b/] },
  { intent:'purchase_issue', confidence:.99, patterns:[/(?:cobrado|cobraron|cargo|pague|pagué|pagado).*(?:sin|no).*(?:entrada|ticket|correo|email)/, /(?:no me llego|no me llegó|no recibi|no recibí).*(?:entrada|ticket)/, /(?:error|fallo|problema).*(?:compra|pago|entrada)/, /\blocalizador\b.*\b(?:no existe|no funciona|no valido|no válido|error|fallo)\b/, /\b(?:web|pagina|página)\b.*\b(?:se cayo|se cayó|fallo|error)\b.*\b(?:compra|comprar|pago|entradas?)\b/, /\b(?:compre|compré|cogi|cogí|saque|saqué)\b.*\bentradas?\b.*\b(?:fallo|error|no existe|no me llego|no me llegó|se cayo|se cayó)\b/, /\b(?:pago|compra)\b.*\b(?:hecho|realizado|cobrado)\b.*\b(?:fallo|error|no existe)\b/] },
  { intent:'refund', confidence:.98, patterns:[/\b(?:reembolso|devolucion|devolución|devolver|anular|cancelar)\b.*\b(?:entrada|ticket|compra|dinero)?\b/, /\b(?:cambiar|mover|pasar)\b.{0,25}\b(?:entrada|ticket|sesion|sesión|fecha|dia|día|hora)\b/, /\bme equivoque\b.*\b(?:entrada|sesion|sesión|hora|dia|día)\b/, /\b(?:compre|compré|cogi|cogí|saque|saqué)\b.*\bentradas?\b.*\b(?:no paga|no pagaba|gratis|sobra|de mas|de más)\b/, /\bme sobra\b.*\bentrada\b/] },
  { intent:'lost_property', confidence:.98, patterns:[/\b(?:perdi|perdí|he perdido|olvide|olvidé|me deje|me dejé|objeto perdido)\b/] },
  { intent:'complaint', confidence:.98, patterns:[/\b(?:reclamacion|reclamación|queja|reclamar|hoja de reclamaciones|mal servicio)\b/] },
  { intent:'child_pays', confidence:.97, patterns:[/(?:nino|niño|nina|niña|hijo|hija|bebe|bebé|menor).{0,30}\b(?:paga|pagan|gratis)\b/, /\b(?:paga|pagan)\b.{0,30}(?:nino|niño|hijo|hija|bebe|bebé|menor|anos|años)/, /\b\d{1,2}\s*(?:anos|años)\b.*\b(?:paga|gratis|entrada)\b/] },
  { intent:'birthdays', confidence:.97, patterns:[/\b(?:cumple|cumpleanos|cumpleaños|cumplean|celebrar.*(?:hijo|hija|nino|niño|nina|niña))\b/] },
  { intent:'premieres', confidence:.96, test:t=>looksLikeReleaseQuestion(t), patterns:[/\b(?:estreno|estrena|estrenan|cuando sale|para cuando|fecha.*(?:peli|pelicula|película)|vais a poner|van a poner|la ponen|vais a tener|van a tener|tendreis|tendréis|traereis|traeréis|vais a traer)\b/] },
  { intent:'groups', confidence:.97, patterns:[/\b(?:alumnos|alumnas|alumnado|colegio|instituto|escuela|maestra|maestro|profesora|profesor)\b/, /\bgrupo\b.*\b(?:precio especial|precio|personas|alumnos|reservar|sala|disponibilidad)\b/, /\bprecio de grupo\b/, /\b(?:empresa|sala entera|alquiler de sala)\b/, /\b\d{1,3}\s+amigos\b.*\b(?:precio|grupo|descuento)\b/, /\b(?:precio especial|sesion privada|sesión privada|alquilar (?:una )?sala|reservar (?:una )?sala)\b/, /\b\d{2,3}\s*(?:personas|alumnos|ninos|niños)\b.*\b(?:precio|grupo|manana|mañana|reservar|disponibilidad)\b/] },
  { intent:'hours', confidence:.96, patterns:[/\b(?:esta abierto|está abierto|estan abiertos|abren hoy|abierto hoy|cerrado hoy|a que hora abren|a qué hora abren|a que hora cierran|a qué hora cierran|horario de apertura|cuando abren|cuándo abren|cuando cierran|cuándo cierran|hay cine hoy|taquilla.*(?:abre|abren|cierra|horario)|a que hora abre la taquilla)\b/] },
  { intent:'seat_layout', confidence:.95, patterns:[/\b(?:filas?|butacas?)\b.*\b(?:arriba|abajo|pantalla|cuentan|numeracion|numeración)\b/, /\bfila 1\b.*\b(?:pantalla|cerca|lejos)\b/] },
  { intent:'showtimes', confidence:.94, patterns:[/\b(?:cartelera|sesion|sesión|sesiones|horario|horarios|pases|que ponen|que echan|echan|ponen|que hay|pelis|peliculas|películas)\b/, /\b(?:hoy|manana|mañana|viernes|sabado|sábado|domingo|lunes|martes|miercoles|miércoles|jueves)\b.*\b(?:peli|sesion|sesión|ponen|hay)?\b/, /\b(?:quiero|queremos|voy|vamos|iremos|pensamos)\b.{0,20}\b(?:ir al cine|ir a ver|ver una peli|ver una pelicula|ver una película|al cine)\b/, /\b(?:reservar|comprar|sacar)\b.{0,20}\b(?:entradas?|tickets?)\b/, /\b(?:quiero|queremos|voy|vamos|iremos)\s+ir\b.{0,20}\b(?:hoy|manana|mañana|esta noche|esta tarde|el finde|fin de semana)\b/] },
  { intent:'prices', confidence:.94, patterns:[/\b(?:precio|precios|cuanto cuesta|cuánto cuesta|cuanto sale|cuánto sale|a cuanto|a cuánto|que vale|qué vale|cuanto vale|cuánto vale|cuanto valen|cuanto cuestan|tarifa|entrada normal|estudiante|pensionista)\b/, /\b(?:descuento|descuentos|carnet joven|carne joven|oferta|ofertas|promo|promocion|promoción|2x1|dia del espectador|día del espectador)\b/, /\b(?:paga|pagan|cobra|cobran)\b.*\b(?:nino|niño|nina|niña|hijo|hija|menor)\b/, /\b(?:hijo|hija|nino|niño|menor)\b.*\b(?:paga|pagan|gratis|entrada)\b/] },
  { intent:'combos', confidence:.95, patterns:[/\b(?:combo|combos|cotufas|palomitas)\b/] },
  { intent:'parking', confidence:.95, patterns:[/\b(?:parking|aparcamiento|aparcar|aparco|estacionamiento|dejo el coche)\b/] },
  { intent:'location', confidence:.95, patterns:[/\b(?:donde esta|donde estais|donde se encuentran|donde estan|dónde estáis|dónde se encuentran|ubicacion|ubicación|direccion|dirección|como llegar|cómo llegar)\b/] },
  { intent:'contact', confidence:.95, patterns:[/\b(?:telefono|teléfono|correo|email|contacto|numero de telefono|número de teléfono)\b/] },
  { intent:'language', confidence:.95, patterns:[/\b(?:idioma|vose|vo|v\.o\.|version original|versión original|subtitulos|subtítulos|doblada|doblaje|castellano|espanol|español|ingles|inglés)\b/] },
  { intent:'occupancy', confidence:.95, patterns:[/\b(?:queda sitio|quedan entradas|hay sitio|aforo|ocupacion|ocupación|butacas libres|asientos libres|esta llena|está llena|capacidad|agotada|agotado|agotadas|sin entradas|no quedan entradas|sold out|sesion completa|sesión completa)\b/] },
  { intent:'payment_methods', confidence:.95, patterns:[/\b(?:tarjeta|efectivo|bizum|apple pay|google pay|metodo de pago|método de pago|pagar con)\b/] },
  { intent:'outside_food', confidence:.95, patterns:[/\b(?:comida de fuera|comida del exterior|llevar comida|traer comida|meter comida|bebida de fuera|llevar bebida|traer bebida)\b/] },
  { intent:'trailer', confidence:.94, patterns:[/\b(?:trailer|tráiler|avance)\b/] },
  { intent:'recommendation', confidence:.92, patterns:[/\b(?:recomiendame|recomiéndame|recomiendan|recomendais|recomendáis|que me recomiendan|qué me recomiendan|recomendacion|recomendación|cual veo|cuál veo|merece la pena|algo para niños|algo pa ninos|algo pa niños)\b/, /\b(?:otra|otro)\b.*\b(?:peli|pelicula|película|de miedo|de terror|de comedia|de accion|de acción|familiar|de drama)\b/, /\b(?:peli|pelicula|película|algo|una)\b.{0,14}\b(?:de miedo|de terror|de comedia|familiar)\b/, /\bno quiero esa\b/, /\b(?:algo|una|un)\b.{0,15}\b(?:de miedo|de terror|de comedia|de accion|de acción|de aventura|de drama|de romance|familiar|para reir|para reír|para llorar)\b/, /\bnada de (?:miedo|terror)\b/, /\balgo mas corto\b/, /\bquiero ir esta noche\b/, /\bque (?:peli|pelicula|película) (?:me recomiendas|veo|me aconsejas)\b/] },
  { intent:'live', confidence:.97, patterns:[/\b(?:en directo|ahora mismo|que estan poniendo|qué están poniendo|que ponen ahora|proyectando ahora|que peli esta puesta ahora|que pelicula esta puesta ahora|peli puesta ahora)\b/] },
  { intent:'home', confidence:.99, patterns:[/^(?:hola+|ola+|buenas+|wenas+|buenos dias|buenas tardes|buenas noches|hey|ey|holi|que tal|qué tal)[!. ]*$/, /^(?:menu|menú|cancelar|salir|empezar de nuevo|otra cosa|cambiar de tema|olvida(?:lo| el cumpleanos| el cumpleaños)?|dejalo|déjalo)[!. ]*$/] },
  { intent:'acknowledgement', confidence:.96, patterns:[/^(?:vale|ok|okay|perfecto|genial|de acuerdo|entendido|listo|bien)[!. ]*$/] },
  { intent:'thanks', confidence:.95, patterns:[/^(?:gracias|muchas gracias|perfecto gracias|genial gracias|vale gracias)(?:,? eso es todo|,? nada mas)?[!. ]*$/] },
  { intent:'goodbye', confidence:.95, patterns:[/^(?:adios|hasta luego|nos vemos|chao|bye|eso es todo|nada mas)[!. ]*$/] }
];

export function classifyCinemaIntent(rawText, { context={} }={}) {
  const normalized=normalizeCasualQuery(rawText);
  if(!normalized) return { intent:'home', confidence:1, normalized, source:'engine', matches:[] };

  // El estado conversacional manda sobre el texto aislado. Dentro de un
  // cumpleaños activo, respuestas como "34", "sí", "vale" o "perfecto"
  // pertenecen al cumpleaños. Así "Perfecto" nunca termina resolviéndose como
  // la película "UN PLAN PERFECTO".
  if (context?.birthdayPlan?.active) {
    const short = String(rawText || '').trim();
    if (/^\d{1,3}$/.test(short) || /^(?:si|sí|vale|ok|okay|perfecto|genial|de acuerdo|correcto|entendido|listo|bien|me sirve|esta bien|está bien|adelante|confirmo|confirmado)$/iu.test(short)) {
      return { intent:'birthdays', confidence:.995, normalized, source:'context', matches:[{intent:'birthdays',confidence:.995}] };
    }
  }

  const matches=[];
  for(const rule of RULES) {
    let matched=Boolean(rule.test?.(normalized));
    if(!matched) matched=(rule.patterns||[]).some(pattern=>pattern.test(normalized));
    if(matched) matches.push({ intent:rule.intent, confidence:rule.confidence });
  }

  // A short unknown title in a cinema conversation is useful, but only as a low-risk
  // premiere/movie query. Pending-choice handling runs before this classifier.
  if(!matches.length && looksLikeBareMovieTitle(rawText)) {
    matches.push({ intent:'premieres', confidence:.72 });
  }

  const legacy=smartIntent(rawText);
  if(legacy && legacy!=='unknown') {
    const existing=matches.find(row=>row.intent===legacy);
    if(existing) existing.confidence=Math.max(existing.confidence,.90);
    else matches.push({ intent:legacy, confidence:.82 });
  }

  // Conversation state can increase confidence without changing the user's words.
  if(context?.lastTopic==='premieres' && !matches.length && String(rawText||'').trim().length<=100) {
    matches.push({ intent:'premieres', confidence:.68 });
  }
  if(context?.birthdayPlan?.active && /^(?:no|cambiar|modificar|otra opcion|otra opción)$/iu.test(String(rawText||'').trim())) {
    const conflicting=matches.some(x=>['human','purchase_issue','refund','lost_property','complaint','goodbye'].includes(x.intent));
    if(!conflicting) matches.push({intent:'birthdays',confidence:.93});
  }

  // Prioridades semánticas sobre la confianza bruta de cada regla:
  // - "silla de ruedas" es accesibilidad aunque también diga "hay sitio".
  // - "cuánto sale ir 4 con cotufas" es presupuesto/visita, no solo combos.
  // - Un problema de compra/cambio manda sobre cualquier otra mención.
  const boost=(intent,value)=>{
    const row=matches.find(item=>item.intent===intent);
    if(row) row.confidence=Math.max(row.confidence,value);
  };
  if(/\b(?:silla de ruedas|movilidad reducida|pmr|accesibilidad|accesible|discapacidad)\b/.test(normalized)) boost('accessibility',.995);
  if(matches.some(item=>item.intent==='visit_plan')) boost('visit_plan',.97);
  if(/\b(?:cuanto|cuánto)\b.{0,24}\b(?:valen|cuestan)\b/.test(normalized)) boost('prices',.99);
  else if(/\b(?:cuanto|cuánto)\b/.test(normalized) && matches.some(item=>item.intent==='prices') && !matches.some(item=>item.intent==='showtimes')) boost('prices',.96);
  if(matches.some(item=>['purchase_issue','refund','lost_property','complaint','human'].includes(item.intent))) {
    for(const item of matches) {
      if(['purchase_issue','refund','lost_property','complaint','human'].includes(item.intent)) item.confidence=Math.max(item.confidence,.99);
    }
  }

  matches.sort((a,b)=>b.confidence-a.confidence);
  const best=matches[0] || { intent:'unknown', confidence:.25 };
  // Intenciones secundarias para respuestas combinadas (p.ej. horario+precio).
  const secondaryIntents=matches.slice(1).map(item=>item.intent).filter(intent=>intent!==best.intent);
  return { ...best, normalized, source:'engine', matches, secondaryIntents };
}
