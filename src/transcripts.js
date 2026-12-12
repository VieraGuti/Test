import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { ROOT, config } from './config.js';
import { getStore, mutate } from './store.js';

const LOGO_PATH = path.join(ROOT, 'assets', 'zentral-logo.png');
let logoDataUriCache = null;

let runtimePublicOrigin = '';

function normalizeOrigin(value = '') {
  const raw = String(value || '').trim().replace(/\/+$/, '');
  if (!raw) return '';
  try {
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol)) return '';
    return url.origin;
  } catch {
    return '';
  }
}

export function setTranscriptPublicOrigin(origin) {
  const normalized = normalizeOrigin(origin);
  if (normalized) {
    runtimePublicOrigin = normalized;
    try {
      const current = getStore().transcriptPublicOrigin || '';
      if (current !== normalized) {
        mutate(state => { state.transcriptPublicOrigin = normalized; }).catch(() => {});
      }
    } catch {}
  }
  return getTranscriptPublicOrigin();
}

export function getTranscriptPublicOrigin() {
  let persisted = '';
  try { persisted = normalizeOrigin(getStore().transcriptPublicOrigin || ''); } catch {}
  return normalizeOrigin(config.transcriptPublicBaseUrl) || runtimePublicOrigin || persisted || '';
}

export async function createTranscriptShare({ ticketNumber, source = 'ticket', filePath, filename }) {
  if (!filePath) throw new Error('Transcript sin filePath');
  const resolved = path.resolve(filePath);
  const transcriptRoot = path.resolve(ROOT, 'data', 'transcripts');
  if (!(resolved === transcriptRoot || resolved.startsWith(transcriptRoot + path.sep))) {
    throw new Error('Ruta de transcript fuera del directorio permitido');
  }

  const existing = Object.entries(getStore().transcriptShares || {})
    .find(([, item]) => item?.filePath === resolved);
  if (existing) return { token: existing[0], ...existing[1] };

  const token = crypto.randomBytes(24).toString('base64url');
  const record = {
    ticketNumber: Number(ticketNumber) || 0,
    source: String(source || 'ticket'),
    filePath: resolved,
    filename: String(filename || path.basename(resolved)),
    createdAt: new Date().toISOString()
  };
  await mutate(state => {
    state.transcriptShares ||= {};
    state.transcriptShares[token] = record;
    const entries = Object.entries(state.transcriptShares);
    if (entries.length > 2000) {
      entries.sort((a, b) => String(a[1]?.createdAt || '').localeCompare(String(b[1]?.createdAt || '')));
      for (const [oldToken] of entries.slice(0, entries.length - 2000)) delete state.transcriptShares[oldToken];
    }
  });
  return { token, ...record };
}

export function transcriptShareUrl(token, { download = false } = {}) {
  const origin = getTranscriptPublicOrigin();
  if (!origin || !token) return '';
  return `${origin}/transcripts/${encodeURIComponent(String(token))}${download ? '/download' : ''}`;
}

export async function readTranscriptShare(token) {
  const record = getStore().transcriptShares?.[String(token)] || null;
  if (!record?.filePath) return null;
  const transcriptRoot = path.resolve(ROOT, 'data', 'transcripts');
  const resolved = path.resolve(record.filePath);
  if (!(resolved === transcriptRoot || resolved.startsWith(transcriptRoot + path.sep))) return null;
  try {
    const buffer = await fs.readFile(resolved);
    return { token: String(token), ...record, filePath: resolved, buffer };
  } catch {
    return null;
  }
}

function esc(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function nl2br(value = '') {
  return esc(value).replace(/\r?\n/g, '<br>');
}

function padTicket(value) {
  return String(Number(value) || 0).padStart(4, '0');
}

export function ticketLabel(number) {
  return `#${padTicket(number)}`;
}

export async function nextTicketNumber(scope = 'general') {
  let next = 1;
  await mutate(state => {
    state.ticketCounters ||= {};
    const current = Number(state.ticketCounters[scope] || 0);
    next = current + 1;
    state.ticketCounters[scope] = next;
  });
  return next;
}

async function logoDataUri() {
  if (logoDataUriCache !== null) return logoDataUriCache;
  try {
    const buf = await fs.readFile(LOGO_PATH);
    logoDataUriCache = `data:image/png;base64,${buf.toString('base64')}`;
  } catch {
    logoDataUriCache = '';
  }
  return logoDataUriCache;
}

function formatDate(value) {
  if (!value) return '—';
  try {
    return new Intl.DateTimeFormat('es-ES', {
      timeZone: 'Atlantic/Canary',
      dateStyle: 'medium',
      timeStyle: 'short'
    }).format(new Date(value));
  } catch {
    return String(value);
  }
}

function roleClass(role) {
  if (role === 'customer') return 'customer';
  if (role === 'staff') return 'staff';
  return 'system';
}

function roleLabel(message) {
  if (message.role === 'customer') return message.authorName || 'Cliente';
  if (message.role === 'staff') return message.authorName || 'Zentral Center';
  return message.authorName || 'Sistema';
}

function attachmentHtml(item) {
  if (!item) return '';
  const name = esc(item.name || 'archivo');
  const url = esc(item.url || '');
  if (!url) return `<span class="attachment">📎 ${name}</span>`;
  const image = /\.(?:png|jpe?g|gif|webp)(?:\?|$)/i.test(item.url || '');
  if (image) {
    return `<a class="attachment image" href="${url}" target="_blank" rel="noreferrer"><img src="${url}" alt="${name}"><span>📎 ${name}</span></a>`;
  }
  return `<a class="attachment" href="${url}" target="_blank" rel="noreferrer">📎 ${name}</a>`;
}

export async function renderTranscriptHtml({
  ticketNumber,
  source = 'Discord',
  customerName = 'Cliente',
  customerId = '',
  phone = '',
  openedAt,
  closedAt,
  handledBy = '',
  messages = []
}) {
  const logo = await logoDataUri();
  const safeMessages = Array.isArray(messages) ? messages : [];
  const messageCount = safeMessages.filter(m => m.role !== 'system').length;
  const openedMs = openedAt ? new Date(openedAt).getTime() : NaN;
  const closedMs = closedAt ? new Date(closedAt).getTime() : Date.now();
  const durationMin = Number.isFinite(openedMs) && Number.isFinite(closedMs)
    ? Math.max(0, Math.round((closedMs - openedMs) / 60000))
    : null;

  const timeline = safeMessages.map((message, index) => {
    const cls = roleClass(message.role);
    const attachments = (message.attachments || []).map(attachmentHtml).join('');
    const body = message.text ? `<div class="body">${nl2br(message.text)}</div>` : '';
    return `<article class="msg ${cls}" data-search="${esc(`${roleLabel(message)} ${message.text || ''}`.toLowerCase())}">
      <div class="avatar">${esc((roleLabel(message).trim()[0] || 'Z').toUpperCase())}</div>
      <div class="bubble">
        <div class="meta"><strong>${esc(roleLabel(message))}</strong><span>${esc(formatDate(message.at))}</span></div>
        ${body}
        ${attachments ? `<div class="attachments">${attachments}</div>` : ''}
      </div>
    </article>`;
  }).join('\n');

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow,noarchive">
<title>Zentral Center · Ticket ${esc(ticketLabel(ticketNumber))}</title>
<style>
:root{color-scheme:dark;--bg:#0b1019;--panel:#121a27;--panel2:#182233;--text:#f4f7fb;--muted:#9eabc0;--accent:#6f8fd8;--line:#26344a;--customer:#1b2b4a;--staff:#173c31;--system:#2b2d36}
*{box-sizing:border-box}body{margin:0;background:radial-gradient(circle at 15% 0,#17233a 0,#0b1019 42%);color:var(--text);font-family:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}.wrap{max-width:980px;margin:auto;padding:calc(28px + env(safe-area-inset-top)) max(18px,env(safe-area-inset-right)) calc(64px + env(safe-area-inset-bottom)) max(18px,env(safe-area-inset-left))}.top{display:flex;align-items:center;gap:18px;margin-bottom:18px}.logo{width:72px;height:72px;object-fit:contain;background:#fff;border-radius:18px;padding:8px}.brand h1{margin:0;font-size:clamp(25px,4vw,38px)}.brand p{margin:5px 0 0;color:var(--muted)}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;margin:18px 0}.card{background:rgba(18,26,39,.88);border:1px solid var(--line);border-radius:15px;padding:14px}.card small{display:block;color:var(--muted);margin-bottom:5px}.card strong{overflow-wrap:anywhere}.toolbar{position:sticky;top:8px;z-index:2;display:flex;gap:8px;background:rgba(11,16,25,.9);backdrop-filter:blur(10px);padding:10px 0}.toolbar input{flex:1;min-width:0;background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:12px 14px;color:var(--text);font-size:15px}.toolbar button,.toolbar a{background:var(--panel2);border:1px solid var(--line);border-radius:12px;padding:10px 14px;color:var(--text);cursor:pointer;text-decoration:none;white-space:nowrap}.chat{margin-top:12px}.msg{display:flex;gap:10px;margin:13px 0;align-items:flex-start}.msg.staff{flex-direction:row-reverse}.avatar{width:34px;height:34px;flex:0 0 34px;border-radius:50%;display:grid;place-items:center;background:#25334a;font-weight:800}.bubble{max-width:min(78%,700px);border:1px solid var(--line);padding:11px 13px;border-radius:16px;background:var(--panel)}.customer .bubble{background:var(--customer);border-top-left-radius:5px}.staff .bubble{background:var(--staff);border-top-right-radius:5px}.system{justify-content:center}.system .avatar{display:none}.system .bubble{background:var(--system);max-width:90%;text-align:center;color:#c7cfdb}.meta{display:flex;gap:14px;justify-content:space-between;align-items:center;font-size:12px;color:var(--muted);margin-bottom:5px}.meta strong{color:var(--text);font-size:13px}.body{font-size:15px;line-height:1.45;overflow-wrap:anywhere}.attachments{display:grid;gap:7px;margin-top:9px}.attachment{display:block;color:#bad0ff;text-decoration:none;background:#0d1420;border:1px solid var(--line);padding:8px;border-radius:10px}.attachment.image img{display:block;max-width:100%;max-height:360px;border-radius:8px;margin-bottom:6px}.footer{text-align:center;color:var(--muted);margin-top:32px;font-size:13px}.hidden{display:none!important}@media(max-width:600px){.wrap{padding:calc(16px + env(safe-area-inset-top)) 10px calc(34px + env(safe-area-inset-bottom))}.top{align-items:flex-start}.logo{width:54px;height:54px}.brand h1{font-size:25px}.bubble{max-width:88%}.cards{grid-template-columns:1fr 1fr}.toolbar{top:0;gap:6px;overflow-x:auto}.toolbar input{min-width:150px}.toolbar button,.toolbar a{padding:10px;font-size:13px}.meta{display:block}.meta span{display:block;margin-top:2px}.body{font-size:16px;line-height:1.5}}@media(max-width:420px){.cards{grid-template-columns:1fr}.msg{gap:7px}.avatar{width:30px;height:30px;flex-basis:30px}.bubble{max-width:91%;padding:10px 11px}}@media print{body{background:#fff;color:#111}.toolbar{display:none}.card,.bubble{background:#fff!important;color:#111;border-color:#bbb}.brand p,.card small,.meta,.footer{color:#555}.avatar{background:#ddd;color:#111}.attachment{color:#111;background:#fff;border-color:#bbb}.wrap{max-width:none}}
</style>
</head>
<body>
<main class="wrap">
  <header class="top">
    ${logo ? `<img class="logo" src="${logo}" alt="Zentral Center">` : ''}
    <div class="brand"><h1>Ticket ${esc(ticketLabel(ticketNumber))}</h1><p>Cines Zentral Center · Transcript de atención</p></div>
  </header>
  <section class="cards">
    <div class="card"><small>Canal</small><strong>${esc(source)}</strong></div>
    <div class="card"><small>Cliente</small><strong>${esc(customerName || 'Cliente')}</strong></div>
    ${phone ? `<div class="card"><small>Teléfono</small><strong>${esc(phone)}</strong></div>` : ''}
    ${customerId ? `<div class="card"><small>ID cliente</small><strong>${esc(customerId)}</strong></div>` : ''}
    <div class="card"><small>Abierto</small><strong>${esc(formatDate(openedAt))}</strong></div>
    <div class="card"><small>Cerrado</small><strong>${esc(formatDate(closedAt))}</strong></div>
    <div class="card"><small>Mensajes</small><strong>${messageCount}</strong></div>
    ${durationMin != null ? `<div class="card"><small>Duración</small><strong>${durationMin} min</strong></div>` : ''}
    ${handledBy ? `<div class="card"><small>Atendido por</small><strong>${esc(handledBy)}</strong></div>` : ''}
  </section>
  <div class="toolbar"><input id="search" type="search" placeholder="Buscar en la conversación…"><button id="downloadButton" type="button">⬇️ Descargar</button><button id="shareButton" type="button">↗️ Compartir</button><button id="printButton" type="button">🖨️ PDF</button></div>
  <div id="actionToast" role="status" aria-live="polite" style="display:none;position:fixed;left:50%;bottom:max(22px,env(safe-area-inset-bottom));transform:translateX(-50%);z-index:20;background:#111a29;border:1px solid var(--line);border-radius:12px;padding:10px 14px;box-shadow:0 8px 30px #0008;max-width:92vw;text-align:center"></div>
  <section id="chat" class="chat">${timeline || '<div class="system msg"><div class="bubble">No hay mensajes guardados.</div></div>'}</section>
  <footer class="footer">Documento generado automáticamente por Zentral Center. Puedes verlo desde móvil u ordenador y guardarlo como archivo o PDF.</footer>
</main>
<script>
const input=document.getElementById('search');
input?.addEventListener('input',()=>{const q=input.value.trim().toLowerCase();document.querySelectorAll('.msg[data-search]').forEach(el=>el.classList.toggle('hidden',q&&!el.dataset.search.includes(q)));});
const toast=document.getElementById('actionToast');
let toastTimer=null;
function notify(text){if(!toast)return;toast.textContent=text;toast.style.display='block';clearTimeout(toastTimer);toastTimer=setTimeout(()=>{toast.style.display='none';},2600);}
function baseTranscriptUrl(){
  const current=new URL(window.location.href);
  current.hash='';
  current.search='';
  if(current.pathname.endsWith('/download')) current.pathname=current.pathname.slice(0,-'/download'.length);
  let url=current.toString();
  while(url.endsWith('/')) url=url.slice(0,-1);
  return url;
}
const download=document.getElementById('downloadButton');
if(download){download.addEventListener('click',async()=>{
  const url=baseTranscriptUrl()+'/download';
  const finalName='Zentral-Ticket-${padTicket(ticketNumber)}.html';
  download.disabled=true;
  notify('Preparando descarga del transcript…');
  try{
    const response=await fetch(url,{method:'GET',cache:'no-store',credentials:'same-origin'});
    if(!response.ok) throw new Error('HTTP '+response.status);
    const bytes=await response.arrayBuffer();
    const blob=new Blob([bytes],{type:'text/html;charset=utf-8'});
    const file=typeof File==='function' ? new File([blob],finalName,{type:'text/html;charset=utf-8'}) : null;

    // En iPhone/WhatsApp WebView, compartir un File es más fiable que forzar
    // una descarga binaria. El usuario puede elegir "Guardar en Archivos".
    if(file && navigator.share && navigator.canShare && navigator.canShare({files:[file]})){
      try{
        await navigator.share({title:document.title,files:[file]});
        notify('Transcript preparado. Puedes guardarlo en Archivos.');
        return;
      }catch(error){
        if(error && error.name==='AbortError') return;
      }
    }

    // Navegadores normales: descarga mediante Blob local.
    const objectUrl=URL.createObjectURL(blob);
    const a=document.createElement('a');
    a.href=objectUrl;
    a.download=finalName;
    a.rel='noopener';
    a.style.display='none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(()=>URL.revokeObjectURL(objectUrl),15000);
    notify('Descarga preparada.');
  }catch(error){
    // Último fallback: navegación directa al endpoint de descarga.
    // No abrimos pestaña nueva para evitar el "Failed to download" de WebViews.
    notify('Abriendo descarga directa…');
    window.location.assign(url);
  }finally{
    setTimeout(()=>{download.disabled=false;},800);
  }
});}
const share=document.getElementById('shareButton');
if(share){share.addEventListener('click',async()=>{
  const url=baseTranscriptUrl();
  try{
    if(navigator.share){await navigator.share({title:document.title,text:'Transcript de Cines Zentral Center',url});return;}
  }catch(error){if(error&&error.name==='AbortError')return;}
  let copied=false;
  try{if(navigator.clipboard&&window.isSecureContext){await navigator.clipboard.writeText(url);copied=true;}}catch{}
  if(!copied){
    try{const ta=document.createElement('textarea');ta.value=url;ta.setAttribute('readonly','');ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.select();copied=document.execCommand('copy');ta.remove();}catch{}
  }
  if(copied) notify('🔗 Enlace copiado. Ya puedes pegarlo donde quieras.');
  else window.prompt('Copia este enlace para compartir el transcript:',url);
});}
const print=document.getElementById('printButton');
print?.addEventListener('click',()=>window.print());
</script>
</body>
</html>`;
}

export async function writeTranscript({ ticketNumber, source, customerName, customerId, phone, openedAt, closedAt, handledBy, messages }) {
  const html = await renderTranscriptHtml({ ticketNumber, source, customerName, customerId, phone, openedAt, closedAt, handledBy, messages });
  const closed = closedAt ? new Date(closedAt) : new Date();
  const year = String(closed.getFullYear());
  const month = String(closed.getMonth() + 1).padStart(2, '0');
  const dir = path.join(ROOT, 'data', 'transcripts', year, month);
  await fs.mkdir(dir, { recursive: true });
  const safeSource = String(source || 'ticket').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'ticket';
  const filename = `${safeSource}-ticket-${padTicket(ticketNumber)}.html`;
  const filePath = path.join(dir, filename);
  await fs.writeFile(filePath, html, 'utf8');
  return { html, buffer: Buffer.from(html, 'utf8'), filePath, filename };
}

export async function archiveTranscriptRecord(record) {
  await mutate(state => {
    state.transcriptHistory ||= [];
    state.transcriptHistory.push(record);
    if (state.transcriptHistory.length > 1000) state.transcriptHistory = state.transcriptHistory.slice(-1000);
  });
}

export async function fetchDiscordTranscriptMessages(channel, customerId = '') {
  const all = [];
  let before = null;
  while (true) {
    const batch = await channel.messages.fetch({ limit: 100, ...(before ? { before } : {}) }).catch(() => null);
    if (!batch?.size) break;
    all.push(...batch.values());
    const oldest = [...batch.values()].sort((a, b) => a.createdTimestamp - b.createdTimestamp)[0];
    before = oldest?.id;
    if (batch.size < 100 || !before) break;
  }
  all.sort((a, b) => a.createdTimestamp - b.createdTimestamp);
  return all.map(message => ({
    role: message.author?.id === customerId ? 'customer' : (message.author?.bot ? 'system' : 'staff'),
    authorName: message.author?.globalName || message.author?.displayName || message.author?.username || 'Usuario',
    authorId: message.author?.id || '',
    text: message.content || '',
    at: new Date(message.createdTimestamp).toISOString(),
    attachments: [...(message.attachments?.values?.() || [])].map(item => ({ name: item.name || 'archivo', url: item.url }))
  }));
}
