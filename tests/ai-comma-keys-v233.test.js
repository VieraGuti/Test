import test from 'node:test';
import assert from 'node:assert/strict';
import { config } from '../src/config.js';
import { askZentralAi, zentralAiAttempts } from '../src/assistant/llm.js';
import { loadCinemaConfig } from '../src/cinema.js';

// V2.33: varias claves por variable separadas por comas/espacios/saltos,
// sin duplicados, y log seguro de proveedor. Claves falsas, red simulada.

function withAiConfig(providerKeys, fn) {
  const previous = { ...config };
  Object.assign(config, {
    zentralAiEnabled: true,
    zentralAiApiKey: '',
    zentralAiMaxPerContactHour: 50,
    zentralAiMaxPerDay: 500,
    zentralAiProviderKeys: providerKeys
  });
  return Promise.resolve().then(fn).finally(() => Object.assign(config, previous));
}

test('V2.33 comas: varias claves en una variable, en orden y sin duplicados', async () => {
  await withAiConfig({
    ZENTRAL_AI_GEMINI_1: ' fake-g1, fake-g2 ,fake-g1 ',
    ZENTRAL_AI_GROQ_1: 'fake-r1,fake-r2, fake-r3,fake-r4',
    ZENTRAL_AI_GROQ_2: 'fake-r2',
    ZENTRAL_AI_COHERE_1: 'fake-c1',
    ZENTRAL_AI_OPENROUTER_1: 'fake-o1',
    ZENTRAL_AI_OPENROUTER_2: 'fake-o2',
    ZENTRAL_AI_OPENROUTER_3: 'fake-o3'
  }, async () => {
    const attempts = zentralAiAttempts();
    assert.deepEqual(attempts.map(a => a.name), [
      'gemini', 'gemini',
      'groq', 'groq', 'groq', 'groq',
      'cohere',
      'openrouter', 'openrouter', 'openrouter'
    ]);
    assert.deepEqual(attempts.map(a => a.key), [
      'fake-g1', 'fake-g2',
      'fake-r1', 'fake-r2', 'fake-r3', 'fake-r4',
      'fake-c1',
      'fake-o1', 'fake-o2', 'fake-o3'
    ]);
  });
});

test('V2.33 comas: espacios, saltos, punto y coma y comillas se limpian', async () => {
  await withAiConfig({
    ZENTRAL_AI_GEMINI_1: '  "fake-g1" ,\n fake-g2 ; fake-g3\tfake-g2  ',
    ZENTRAL_AI_COHERE_1: ' , ; '
  }, async () => {
    assert.deepEqual(zentralAiAttempts().map(a => a.key), ['fake-g1', 'fake-g2', 'fake-g3']);
  });
});

test('V2.33 compatibilidad: una clave por variable sigue igual', async () => {
  await withAiConfig({
    ZENTRAL_AI_GEMINI_1: 'fake-g1',
    ZENTRAL_AI_GEMINI_2: 'fake-g2'
  }, async () => {
    assert.deepEqual(zentralAiAttempts().map(a => `${a.name}:${a.key}`), [
      'gemini:fake-g1',
      'gemini-2:fake-g2'
    ]);
  });
});

test('V2.33 log: fallo y ok con proveedor, sin claves ni mensaje del cliente', async () => {
  await loadCinemaConfig();
  const lines = [];
  const originalLog = console.log;
  const originalWarn = console.warn;
  console.log = (...args) => lines.push(args.join(' '));
  console.warn = (...args) => lines.push(args.join(' '));
  try {
    await withAiConfig({
      ZENTRAL_AI_GEMINI_1: 'fake-g1,fake-g2',
      ZENTRAL_AI_COHERE_1: 'fake-c1'
    }, async () => {
      let calls = 0;
      const answer = await askZentralAi({
        to: '34677777777',
        text: 'mensaje privado de prueba',
        fetchImpl: async () => {
          calls += 1;
          if (calls < 3) return { ok: false, status: 429, json: async () => ({}) };
          return {
            ok: true,
            status: 200,
            json: async () => ({ choices: [{ message: { content: 'Perdone, se lo confirma el personal. ¿Me dice su nombre?' } }] })
          };
        }
      });
      assert.match(answer, /personal/);
      assert.equal(calls, 3);
    });
  } finally {
    console.log = originalLog;
    console.warn = originalWarn;
  }
  assert.deepEqual(lines, [
    '[ZENTRAL AI] proveedor=gemini fallo, siguiente',
    '[ZENTRAL AI] proveedor=gemini fallo, siguiente',
    '[ZENTRAL AI] proveedor=cohere ok'
  ]);
  assert.doesNotMatch(lines.join('\n'), /fake-|mensaje privado/);
});
