import { spawn, spawnSync } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { access, chmod, mkdir, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { config, ROOT } from './config.js';
import { setTranscriptPublicOrigin } from './transcripts.js';

let tunnelProcess = null;
let stopping = false;
let restartTimer = null;
let lastPublicOrigin = '';
let missingBinary = false;
let installingBinary = null;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export function extractQuickTunnelUrl(text = '') {
  const match = String(text).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/i);
  return match ? match[0].replace(/\/+$/, '') : '';
}

export function buildWhatsAppWebhookUrl(origin) {
  const base = String(origin || '').replace(/\/+$/, '');
  const pathName = String(config.whatsappWebhookPath || '/webhooks/whatsapp').startsWith('/')
    ? String(config.whatsappWebhookPath || '/webhooks/whatsapp')
    : `/${config.whatsappWebhookPath}`;
  return `${base}${pathName}`;
}

export function cloudflaredAssetFor(platform = process.platform, arch = process.arch) {
  if (platform === 'linux') {
    const suffix = {
      x64: 'linux-amd64',
      arm64: 'linux-arm64',
      arm: 'linux-arm',
      ia32: 'linux-386'
    }[arch];
    return suffix ? `cloudflared-${suffix}` : '';
  }
  if (platform === 'win32') {
    const suffix = arch === 'x64' ? 'windows-amd64.exe' : arch === 'ia32' ? 'windows-386.exe' : '';
    return suffix ? `cloudflared-${suffix}` : '';
  }
  if (platform === 'darwin') {
    const suffix = arch === 'arm64' ? 'darwin-arm64.tgz' : arch === 'x64' ? 'darwin-amd64.tgz' : '';
    return suffix ? `cloudflared-${suffix}` : '';
  }
  return '';
}

export function cloudflaredDownloadUrl(platform = process.platform, arch = process.arch) {
  const asset = cloudflaredAssetFor(platform, arch);
  if (!asset || asset.endsWith('.tgz')) return '';
  return `https://github.com/cloudflare/cloudflared/releases/latest/download/${asset}`;
}

export function localCloudflaredPath(platform = process.platform) {
  return path.join(ROOT, '.runtime', platform === 'win32' ? 'cloudflared.exe' : 'cloudflared');
}

function binaryWorks(executable) {
  try {
    const result = spawnSync(executable, ['--version'], {
      windowsHide: true,
      stdio: 'ignore',
      timeout: 7000
    });
    return result.status === 0;
  } catch {
    return false;
  }
}

async function fileExists(file) {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

async function downloadCloudflared() {
  if (installingBinary) return installingBinary;

  installingBinary = (async () => {
    const url = cloudflaredDownloadUrl();
    if (!url) {
      throw new Error(`No hay binario automático de cloudflared para ${process.platform}/${process.arch}.`);
    }

    const destination = localCloudflaredPath();
    const runtimeDir = path.dirname(destination);
    const temp = `${destination}.download`;
    await mkdir(runtimeDir, { recursive: true });

    console.log(`[WHATSAPP TUNNEL] cloudflared no está instalado. Descargando binario oficial para ${process.platform}/${process.arch}…`);

    const response = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(120000),
      headers: { 'User-Agent': 'Zentral-Cine-Bot/cloudflared-bootstrap' }
    });

    if (!response.ok || !response.body) {
      throw new Error(`Descarga de cloudflared falló: HTTP ${response.status}`);
    }

    try {
      await pipeline(Readable.fromWeb(response.body), createWriteStream(temp, { mode: 0o755 }));
      if (process.platform !== 'win32') await chmod(temp, 0o755);
      await rename(temp, destination);
      if (process.platform !== 'win32') await chmod(destination, 0o755);
    } catch (error) {
      try { await unlink(temp); } catch {}
      throw error;
    }

    if (!binaryWorks(destination)) {
      try { await unlink(destination); } catch {}
      throw new Error('El binario descargado de cloudflared no pudo ejecutarse.');
    }

    console.log(`[WHATSAPP TUNNEL] cloudflared listo → ${destination}`);
    return destination;
  })();

  try {
    return await installingBinary;
  } finally {
    installingBinary = null;
  }
}

async function resolveCloudflaredExecutable() {
  const configured = String(config.cloudflaredPath || '').trim();
  if (configured) {
    if (binaryWorks(configured)) return configured;
    console.warn(`[WHATSAPP TUNNEL] CLOUDFLARED_PATH no es ejecutable: ${configured}`);
  }

  const pathCommand = process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared';
  if (binaryWorks(pathCommand)) return pathCommand;

  const local = localCloudflaredPath();
  if (await fileExists(local)) {
    if (process.platform !== 'win32') {
      try { await chmod(local, 0o755); } catch {}
    }
    if (binaryWorks(local)) return local;
  }

  if (!config.whatsappTunnelAutoInstall) return pathCommand;
  return downloadCloudflared();
}

export function buildSubscribedAppsForm(callback, verifyToken) {
  // La referencia de Meta para subscribed_apps usa parámetros de
  // formulario (curl -d override_callback_uri=... -d verify_token=...),
  // no un cuerpo JSON. Con JSON Meta devolvía «Invalid parameter» y el
  // webhook quedaba apuntando al túnel anterior tras cada reinicio.
  return new URLSearchParams({
    override_callback_uri: String(callback || ''),
    verify_token: String(verifyToken || '')
  });
}

async function graphPost(url, body = undefined, { form = false, fetchImpl = fetch } = {}) {
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.whatsappAccessToken}`,
      ...(body ? { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json' } : {})
    },
    ...(body ? { body: form ? body.toString() : JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(20000)
  });

  const raw = await response.text();
  let payload = null;
  try { payload = raw ? JSON.parse(raw) : {}; } catch { payload = { raw }; }

  if (!response.ok) {
    const msg = payload?.error?.message || payload?.raw || `${response.status} ${response.statusText}`;
    const code = payload?.error?.code ? ` code=${payload.error.code}` : '';
    const subcode = payload?.error?.error_subcode ? ` subcode=${payload.error.error_subcode}` : '';
    const trace = payload?.error?.fbtrace_id ? ` fbtrace=${payload.error.fbtrace_id}` : '';
    throw new Error(`Meta Graph API ${response.status}${code}${subcode}${trace}: ${msg}`);
  }

  return payload;
}

async function waitUntilPublic(origin) {
  const health = `${origin}/health`;
  let lastError = null;
  for (let attempt = 1; attempt <= 20; attempt++) {
    try {
      const response = await fetch(health, {
        method: 'GET',
        redirect: 'follow',
        signal: AbortSignal.timeout(5000)
      });
      if (response.ok) return true;
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await sleep(Math.min(750 + attempt * 250, 2500));
  }
  throw new Error(`El Quick Tunnel no respondió en /health: ${lastError?.message || 'sin respuesta'}`);
}

export async function updateMetaWhatsAppWebhook(origin, { attempts = 4, delayMs = 5000, fetchImpl = fetch } = {}) {
  if (!config.whatsappAutoUpdateMetaWebhook) return false;
  if (!config.whatsappAccessToken || !config.whatsappBusinessAccountId || !config.whatsappVerifyToken) {
    throw new Error('Faltan WHATSAPP_ACCESS_TOKEN, WHATSAPP_BUSINESS_ACCOUNT_ID o WHATSAPP_VERIFY_TOKEN');
  }

  const endpoint = `https://graph.facebook.com/${config.whatsappApiVersion}/${encodeURIComponent(config.whatsappBusinessAccountId)}/subscribed_apps`;
  const callback = buildWhatsAppWebhookUrl(origin);

  // Meta verifica el callback en el momento de guardarlo. Un Quick Tunnel
  // recién creado puede responder en /health desde este servidor antes de
  // que Meta pueda resolverlo, así que se reintenta con espera creciente
  // en vez de rendirse al primer fallo (antes el webhook quedaba viejo
  // hasta el siguiente reinicio).
  let lastError = null;
  for (let attempt = 1; attempt <= Math.max(1, attempts); attempt++) {
    try {
      await graphPost(endpoint, undefined, { fetchImpl });
      try {
        await graphPost(endpoint, buildSubscribedAppsForm(callback, config.whatsappVerifyToken), { form: true, fetchImpl });
      } catch (formError) {
        // Respaldo: algunas versiones de la Graph API aceptan JSON aquí.
        console.warn(`[WHATSAPP TUNNEL] subscribed_apps en formulario falló (${formError?.message || formError}); probando JSON…`);
        await graphPost(endpoint, {
          override_callback_uri: callback,
          verify_token: config.whatsappVerifyToken
        }, { fetchImpl });
      }
      console.log(`[WHATSAPP TUNNEL] Meta actualizado automáticamente → ${callback}`);
      return true;
    } catch (error) {
      lastError = error;
      if (attempt < attempts) {
        const wait = delayMs * attempt;
        console.warn(`[WHATSAPP TUNNEL] Actualizar Meta falló (intento ${attempt}/${attempts}): ${error?.message || error}. Reintento en ${Math.round(wait / 1000)} s…`);
        await sleep(wait);
      }
    }
  }
  throw lastError || new Error('No se pudo actualizar el webhook en Meta');
}

async function activateOrigin(origin) {
  if (!origin || origin === lastPublicOrigin) return;

  await waitUntilPublic(origin);
  setTranscriptPublicOrigin(origin);
  lastPublicOrigin = origin;
  console.log(`[WHATSAPP TUNNEL] URL pública detectada: ${origin}`);

  try {
    await updateMetaWhatsAppWebhook(origin);
  } catch (error) {
    console.error('[WHATSAPP TUNNEL] No pude actualizar Meta automáticamente:', error?.message || error);
    console.error(`[WHATSAPP TUNNEL] Callback para copiar manualmente: ${buildWhatsAppWebhookUrl(origin)}`);
  }
}

function parseTunnelOutput(chunk) {
  const text = String(chunk || '');
  const origin = extractQuickTunnelUrl(text);
  if (origin) activateOrigin(origin).catch(error => console.error('[WHATSAPP TUNNEL]', error?.message || error));
}

function scheduleRestart() {
  if (stopping || missingBinary || !config.whatsappAutoTunnel || restartTimer) return;
  const delay = Math.max(3, config.whatsappTunnelRestartSeconds) * 1000;
  console.warn(`[WHATSAPP TUNNEL] Se cerró cloudflared. Reintento automático en ${Math.round(delay / 1000)} s…`);
  restartTimer = setTimeout(() => {
    restartTimer = null;
    startWhatsAppQuickTunnel().catch(error => console.error('[WHATSAPP TUNNEL START]', error?.message || error));
  }, delay);
}

export async function startWhatsAppQuickTunnel() {
  if (!config.whatsappEnabled || !config.whatsappAutoTunnel) return null;
  if (tunnelProcess && !tunnelProcess.killed) return tunnelProcess;
  if (missingBinary) return null;

  stopping = false;
  let executable;
  try {
    executable = await resolveCloudflaredExecutable();
  } catch (error) {
    missingBinary = true;
    console.error('[WHATSAPP TUNNEL] No pude preparar cloudflared:', error?.message || error);
    console.error('[WHATSAPP TUNNEL] Comprueba que el hosting permita descargas desde github.com o define CLOUDFLARED_PATH.');
    return null;
  }

  const originUrl = `http://127.0.0.1:${config.whatsappPort}`;
  console.log(`[WHATSAPP TUNNEL] Iniciando Quick Tunnel → ${originUrl}`);

  const child = spawn(executable, ['tunnel', '--url', originUrl], {
    windowsHide: false,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  tunnelProcess = child;

  child.stdout?.on('data', chunk => {
    process.stdout.write(`[cloudflared] ${chunk}`);
    parseTunnelOutput(chunk);
  });

  child.stderr?.on('data', chunk => {
    process.stdout.write(`[cloudflared] ${chunk}`);
    parseTunnelOutput(chunk);
  });

  child.once('error', error => {
    if (error?.code === 'ENOENT') {
      missingBinary = true;
      console.error('[WHATSAPP TUNNEL] No encuentro cloudflared y no pude iniciarlo.');
    } else {
      console.error('[WHATSAPP TUNNEL] Error iniciando cloudflared:', error?.message || error);
    }
  });

  child.once('close', code => {
    if (tunnelProcess === child) tunnelProcess = null;
    if (!stopping) console.warn(`[WHATSAPP TUNNEL] cloudflared terminó (code=${code ?? 'null'}).`);
    scheduleRestart();
  });

  return child;
}

export async function stopWhatsAppQuickTunnel() {
  stopping = true;
  if (restartTimer) {
    clearTimeout(restartTimer);
    restartTimer = null;
  }
  const child = tunnelProcess;
  tunnelProcess = null;
  if (!child || child.killed) return;

  try { child.kill(); } catch {}
  await Promise.race([
    new Promise(resolve => child.once('close', resolve)),
    sleep(2500)
  ]);
}

export function whatsappTunnelStatus() {
  return {
    enabled: config.whatsappAutoTunnel,
    autoInstall: config.whatsappTunnelAutoInstall,
    running: Boolean(tunnelProcess && !tunnelProcess.killed),
    publicOrigin: lastPublicOrigin,
    callbackUrl: lastPublicOrigin ? buildWhatsAppWebhookUrl(lastPublicOrigin) : ''
  };
}
