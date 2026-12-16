import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import 'fake-indexeddb/auto';
import { list } from '../extension/archive.js';
import { defaults, originsFor } from '../extension/config.js';

const root = new URL('../extension/', import.meta.url);
const x = { origin: 'https://x.com', url: 'https://x.com/home', frameId: 0 };
const ui = { url: 'chrome-extension://test/options.html' };
const post = { id: '7', handle: 'demo', text: 'Like if you agree', media: 'none' };

test('manifest references existing assets and grants provider access only on request', () => {
  const m = JSON.parse(readFileSync(new URL('manifest.json', root)));
  assert.deepEqual(m.optional_host_permissions, originsFor({ provider: 'jev', pangram: true }));
  assert.deepEqual(originsFor(defaults), []);
  assert.deepEqual(m.host_permissions, ['https://x.com/*']);
  assert.equal(m.content_scripts[0].run_at, 'document_start');
  for (const path of [m.background.service_worker, m.options_page, m.action.default_popup,
    ...Object.values(m.icons), ...m.content_scripts[0].css, ...m.content_scripts[0].js]) {
    assert.ok(existsSync(new URL(path, root)), path);
  }
});

test('worker restricts settings, rejects unexpected senders and refreshes open tabs', async t => {
  let handler, change, access;
  let settings = { ...defaults, jevKey: 'private', pangramKey: 'secret' };
  const messages = [];
  globalThis.chrome = {
    runtime: {
      getURL: path => 'chrome-extension://test/' + path,
      onMessage: { addListener(fn) { handler = fn; } },
    },
    storage: {
      local: {
        setAccessLevel: async value => { access = value; },
        get: async () => ({ settings }),
      },
      onChanged: { addListener(fn) { change = fn; } },
    },
    tabs: { query: async () => [{ id: 78 }], sendMessage: async (...args) => messages.push(args) },
  };
  t.after(() => delete globalThis.chrome);
  await import('../extension/background.js');
  function send(type, sender, p = post) {
    return new Promise(resolve => assert.equal(handler({ type, post: p }, sender, resolve), true));
  }
  assert.deepEqual(access, { accessLevel: 'TRUSTED_CONTEXTS' });
  assert.deepEqual(await send('settings', x), { enabled: true, following: false });
  assert.equal(await send('judge', { ...x, origin: 'https://elsewhere.example' }), null);
  assert.equal(await send('judge', { ...x, frameId: 2 }), null);
  assert.equal(await send('judge', x, { ...post, id: 'not-a-number' }), null);
  assert.equal(await send('judge', x, { ...post, text: 'x'.repeat(4001) }), null);
  assert.equal(await send('preview', x), null);
  assert.equal((await send('preview', ui)).hide, true);
  assert.equal((await list()).items.length, 0);
  assert.equal((await send('judge', x)).hide, true);
  const { items } = await list();
  assert.equal(items.length, 1);
  assert.doesNotMatch(JSON.stringify(items), /private|secret/);
  settings = { ...settings, enabled: false };
  await change({ settings: { newValue: settings } }, 'local');
  assert.deepEqual(messages, [[78, { type: 'refresh' }]]);
  assert.equal((await send('judge', x)).hide, false);
});
