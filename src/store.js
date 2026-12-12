import fs from 'node:fs/promises';
import path from 'node:path';
import { ROOT } from './config.js';

const defaultFile = path.join(ROOT, 'data', 'state.json');
const initial = {
  followers: {},
  ratings: {},
  warnings: {},
  tickets: {},
  lastCinemaSnapshot: {},
  panelMessageIds: {},
  reviewQueue: [],
  trailerRooms: {},
  whatsapp: { processedMessageIds: [], contacts: {}, followers: {} },
  ticketCounters: { discord: 0, whatsapp: 0 },
  transcriptHistory: [],
  transcriptShares: {},
  transcriptPublicOrigin: ''
};
let state = null;
let stateFile = defaultFile;
let writeChain = Promise.resolve();

export async function loadStore(filePath = defaultFile) {
  stateFile = filePath;
  let raw;
  try {
    raw = await fs.readFile(stateFile, 'utf8');
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
    state = structuredClone(initial);
    await saveStore();
    return state;
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('state.json no contiene un objeto JSON');
    }
    state = { ...structuredClone(initial), ...parsed };
  } catch (error) {
    // Antes, cualquier error de lectura/parseo sobrescribía state.json
    // con el estado inicial: se perdían tickets, contactos de WhatsApp,
    // seguidores, valoraciones y tokens de transcript sin dejar copia.
    // Ahora el fichero dañado se conserva como .corrupt-<fecha> y solo
    // entonces se arranca con estado limpio.
    const backup = `${stateFile}.corrupt-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    await fs.rename(stateFile, backup).catch(() => {});
    console.error(`[STORE] state.json ilegible (${error?.message || error}). Copia conservada en ${backup}; se arranca con estado limpio.`);
    state = structuredClone(initial);
    await saveStore();
  }
  return state;
}

export function getStore() {
  if (!state) throw new Error('Store no cargado');
  return state;
}

export async function saveStore() {
  if (!state) state = structuredClone(initial);
  const snapshot = JSON.stringify(state, null, 2);
  const target = stateFile;
  // La cadena se recupera de un fallo anterior: antes, un solo error de
  // escritura dejaba la promesa rechazada para siempre y ningún guardado
  // posterior llegaba a disco, aunque el bot siguiera funcionando.
  writeChain = writeChain.catch(() => {}).then(async () => {
    const tmp = target + '.tmp';
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(tmp, snapshot, 'utf8');
    await fs.rename(tmp, target);
  });
  return writeChain;
}

export async function mutate(fn) {
  fn(getStore());
  await saveStore();
}
