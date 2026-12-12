import { normalizeText } from './utils.js';

function priceFor(config, pattern) {
  return (config?.prices || []).find(row => pattern.test(normalizeText(row.label)))?.price ?? null;
}

export function validateCinemaResponse(text, cinemaConfig) {
  const raw = String(text || '');
  const t = normalizeText(raw);
  const violations = [];

  // Regla comercial actual: todas las sesiones se proyectan en español.
  if (/\b(?:se proyecta|sesion|sesión|pelicula|película)\b.*\b(?:en ingles|en alemán|en aleman|en frances|en francés|vose|version original|versión original)\b/.test(t)
      && !/\b(?:no|sin|no tenemos|no hay|no ofrece|no ofrecemos)\b/.test(t)) {
    violations.push('language_claim');
  }

  if (/\b(?:menor(?:es)? de 3|menos de 3)\b.*\bgratis\b/.test(t)) violations.push('under3_free_claim');

  const normal = priceFor(cinemaConfig, /entrada normal/);
  const normalClaim = t.match(/entrada normal[^\d]{0,20}(\d+[.,]\d{1,2})\s*€/);
  if (normalClaim && normal != null && Math.abs(Number(normalClaim[1].replace(',','.')) - Number(normal)) > 0.001) violations.push('normal_price_mismatch');

  // Solo valida afirmaciones de *aforo/capacidad*. Un contador como
  // "Sala 3 · 100 butacas libres" NO significa que la sala tenga capacidad 100.
  // V2.18.3 confundía ese contador en vivo con el aforo y bloqueaba incluso
  // respuestas válidas que contenían el enlace directo de compra.
  for (const roomMatch of raw.matchAll(/Sala\s*([1-4])[^\d]{0,30}(\d{2,3})\s*(personas|butacas|plazas)(?:\s+(libres?|disponibles?|ocupadas?|reservadas?))?/gi)) {
    if (roomMatch[4]) continue;
    const expected = Number(cinemaConfig?.business?.rooms?.[roomMatch[1]] || 0);
    if (expected && Number(roomMatch[2]) !== expected) violations.push(`room_${roomMatch[1]}_capacity_mismatch`);
  }

  return { ok: violations.length === 0, violations };
}
