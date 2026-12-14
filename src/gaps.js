// Knowledge gaps v2.31: toda consulta no resuelta queda registrada para
// staff (!gaps) agrupada por frecuencia, con el texto SANEADO: nunca
// teléfonos, emails, tarjetas, DNI ni localizadores de clientes.
import { normalizeText } from './utils.js';
import { gapClusterSignature } from './brain.js';

/** Sanea texto de cliente antes de guardarlo/mostrarlo a staff. */
export function sanitizeGapText(rawText) {
  let s = String(rawText || '').replace(/\s+/g, ' ').trim();
  s = s.replace(/https?:\/\/\S+/gi, '[enlace]');
  s = s.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]');
  // Tarjetas / secuencias largas de dígitos con separadores.
  s = s.replace(/\b(?:\d[ -]?){12,18}\d\b/g, '[tarjeta]');
  // Teléfonos: +34 600 12 34 56, 600123456, 600 12 34 56…
  s = s.replace(/(?:\+\d{1,3}[\s.-]?)?(?:\d[\s.-]?){8,}\d/g, m =>
    m.replace(/\D/g, '').length >= 9 ? '[teléfono]' : m);
  // DNI / NIE.
  s = s.replace(/\b\d{8}[A-Za-z]\b/g, '[dni]');
  s = s.replace(/\b[XYZxyz]\d{7}[A-Za-z]\b/g, '[dni]');
  // Localizadores/referencias tras la palabra clave.
  s = s.replace(/\b(localizador|referencia|reserva|pedido|ticket|entrada)\s*(?:n[ºo.]?\s*)?[:#]?\s*[A-Za-z0-9][A-Za-z0-9-]{3,}\b/gi, '$1 [ref]');
  // «me llamo Nombre Apellido» / «soy Nombre Apellido».
  s = s.replace(/\b(me llamo|mi nombre es|soy)\s+[A-ZÁÉÍÓÚÑ][\wáéíóúñ]+(?:\s+[A-ZÁÉÍÓÚÑ][\wáéíóúñ]+)?/gi, '$1 [nombre]');
  s = s.replace(/@\w+/g, '[@]');
  return s.slice(0, 240);
}

export function gapNormalized(rawText) {
  return normalizeText(sanitizeGapText(rawText).replace(/\[[^\]]+\]/g, ' '))
    .replace(/[^a-z0-9ñ ]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
}

/**
 * Fusiona una consulta no resuelta en la lista de gaps (puro, testeable).
 * Agrupa por cluster (números/horas equivalentes) o texto normalizado.
 */
export function mergeKnowledgeGap(list, rawText, kind = 'unknown', now = new Date().toISOString()) {
  const sample = sanitizeGapText(rawText);
  const normalized = gapNormalized(rawText);
  const gaps = Array.isArray(list) ? list.map(item => ({ ...item })) : [];
  if (!normalized) return gaps;
  const cluster = gapClusterSignature(normalized.replace(/\b(?:mi|telefono|movil|email|correo|numero|nombre|dni|tarjeta|localizador)\b/g, ' '), kind);
  const existing = gaps.find(item => item.cluster === cluster
    || (item.normalized === normalized && item.kind === kind));
  if (existing) {
    existing.count = (existing.count || 1) + 1;
    existing.lastAt = now;
    existing.sample = sample;
    existing.cluster = cluster;
    existing.kind = kind;
  } else {
    gaps.push({ kind, cluster, normalized, sample, count: 1, firstAt: now, lastAt: now });
  }
  return gaps
    .sort((a, b) => (b.count || 0) - (a.count || 0)
      || String(b.lastAt || '').localeCompare(String(a.lastAt || '')))
    .slice(0, 200);
}

function escapeDiscord(text) {
  return String(text || '').replace(/([*_`~|\\])/g, '\\$1').replace(/@/g, '@\u200b');
}

/** Texto de !gaps para staff: agrupado por frecuencia, saneado. */
export function formatKnowledgeGaps(list, limit = 15) {
  const gaps = (Array.isArray(list) ? [...list] : [])
    .sort((a, b) => (b.count || 0) - (a.count || 0)
      || String(b.lastAt || '').localeCompare(String(a.lastAt || '')));
  if (!gaps.length) return '✅ No hay consultas sin respuesta registradas todavía.';
  const total = gaps.reduce((sum, item) => sum + Number(item.count || 1), 0);
  const lines = gaps.slice(0, limit).map((item, index) => {
    const sample = escapeDiscord(sanitizeGapText(item.sample || item.normalized || '')).slice(0, 140);
    const last = item.lastAt ? ` · última ${String(item.lastAt).slice(0, 10)}` : '';
    return `${index + 1}. **${item.count || 1}×** [${String(item.kind || 'unknown').replace(/[^a-z0-9_-]/gi,'')}] ${sample}${last}`;
  });
  const more = gaps.length > limit ? `\n…y ${gaps.length - limit} grupos más.` : '';
  return `🧠 **Knowledge Gaps** · ${total} consultas sin resolver en ${gaps.length} grupos\n\n${lines.join('\n')}${more}\n\nOrdenado por frecuencia: lo de arriba es la respuesta oficial que más urge cargar. Texto saneado (sin teléfonos ni datos de clientes).`;
}
