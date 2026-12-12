export function normalizeText(input='') {
  return String(input)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\|\|/g, '')
    .replace(/[“”«»]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

export function slugify(input='') {
  return normalizeText(input)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'pelicula';
}

export function money(v) {
  return `${Number(v).toFixed(2).replace('.', ',')} €`;
}

export function truncate(text, max=1000) {
  text = String(text ?? '');
  return text.length <= max ? text : text.slice(0, max - 1) + '…';
}

export function unique(arr) { return [...new Set(arr.filter(Boolean))]; }

export function formatDateTime(iso) {
  try {
    const d = new Date(iso);
    return new Intl.DateTimeFormat('es-ES', {
      timeZone: 'Atlantic/Canary', weekday:'short', day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit'
    }).format(d);
  } catch { return String(iso); }
}

export function sameArray(a=[], b=[]) {
  return JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
}
