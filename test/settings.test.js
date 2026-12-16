import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import 'fake-indexeddb/auto';
import { defaults } from '../extension/config.js';
import { setImmediate as flush } from 'node:timers/promises';

test('external services require a key and permission, then switching to local releases access', async t => {
  const page = new JSDOM(readFileSync(new URL('../extension/options.html', import.meta.url), 'utf8'),
    { url: 'https://test.invalid/options.html' });
  const { window } = page;
  const calls = [];
  let saved = { ...defaults };
  let grant = false;
  Object.assign(globalThis, {
    window, document: window.document, location: window.location,
    chrome: {
      runtime: { id: 'test' },
      storage: {
        local: {
          get: async () => ({ settings: saved }),
          set: async ({ settings }) => { saved = settings; },
        },
        onChanged: { addListener() {} },
      },
      permissions: {
        request: async ({ origins }) => { calls.push(['request', ...origins]); return grant; },
        remove: async ({ origins }) => { calls.push(['remove', ...origins]); return true; },
      },
    },
  });
  t.after(() => {
    window.close();
    for (const name of ['window', 'document', 'location', 'chrome']) delete globalThis[name];
  });
  await import('../extension/options.js');
  const $ = id => document.getElementById(id);
  for (let i = 0; i < 30 && !$("counts").textContent; i++) await flush();
  assert.match($("counts").textContent, /No archived posts/);
  const submit = async () => {
    $('settings').requestSubmit();
    await flush();
  };
  document.querySelector('input[value="jev"]').click();
  assert.equal($('jevFields').hidden, false);
  await submit();
  assert.equal(calls.length, 0);
  $('jevKey').value = 'test-key';
  await submit();
  assert.equal(saved.provider, 'local');
  grant = true;
  await submit();
  assert.equal(saved.provider, 'jev');
  assert.equal(saved.threshold, 0.8);
  assert.equal(saved.prompt, defaults.prompt);
  assert.deepEqual(calls.at(-1), ['request', 'https://api.typesafe.ai/*']);
  document.querySelector('input[value="local"]').click();
  await submit();
  assert.deepEqual(calls.at(-1), ['remove', 'https://api.typesafe.ai/*']);
  assert.equal(saved.provider, 'local');
  assert.equal(saved.jevKey, '');
});
