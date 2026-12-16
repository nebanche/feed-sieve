import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEngine } from '../extension/engine.js';
import { defaults } from '../extension/config.js';
import { localJudge } from '../extension/judges.js';

const post = { id: '123', handle: 'demo', text: 'Like if you agree', media: 'none' };
const verdict = localJudge(post);

test('duplicate requests share one provider call and one write, edits are rechecked', async () => {
  let calls = 0;
  const saved = [];
  const engine = createEngine(defaults, p => {
    calls++;
    return localJudge(p);
  }, async p => saved.push(p));
  const batch = await Promise.all(Array.from({ length: 20 }, () => engine.screen(post)));
  assert.ok(batch.every(v => v.hide));
  assert.deepEqual(await engine.screen(post), verdict);
  assert.equal(calls, 1);
  assert.equal(saved.length, 1);
  assert.equal((await engine.screen({ ...post, text: 'A better idea' })).hide, false);
  assert.equal(saved.length, 2);
  assert.equal(calls, 2);
});

test('a slow first result cannot overwrite a hydrated post', async () => {
  const first = Promise.withResolvers();
  const saved = [];
  const engine = createEngine(defaults, p => p.media === 'none' ? first.promise : verdict, async p => saved.push(p));
  const old = engine.screen(post);
  await engine.screen({ ...post, media: 'video' });
  first.resolve(verdict);
  await old;
  assert.deepEqual(saved.map(p => p.media), ['video']);
});

test('bounded concurrency, overload and cancellation leave posts visible', async () => {
  const active = [];
  const engine = createEngine(defaults, (p, s, signal) => new Promise(resolve => {
    active.push(p.id);
    signal.addEventListener('abort', () => resolve(verdict));
  }), async () => assert.fail('canceled request archived'));
  const jobs = Array.from({ length: 54 }, (_, i) => engine.screen({ ...post, id: String(i) }));
  assert.equal(active.length, 6);
  const excess = await engine.screen(post);
  assert.equal(excess.hide, false);
  assert.match(excess.error, /full/);
  engine.stop();
  assert.ok((await Promise.all(jobs)).every(v => !v.hide));
  assert.equal(active.length, 6);
});

test('transient errors are retried, disabled archives stay empty, cache is bounded', async () => {
  let calls = 0;
  let writes = 0;
  const engine = createEngine({ ...defaults, archive: false }, () =>
    ++calls === 1 ? { ...verdict, hide: false, error: 'unavailable' } : verdict, async () => writes++);
  assert.equal((await engine.screen(post)).hide, false);
  assert.deepEqual(await engine.screen(post), verdict);
  for (let i = 1000; i < 1512; ++i) await engine.screen({ ...post, id: String(i) });
  await engine.screen(post);
  assert.equal(calls, 515);
  assert.equal(writes, 0);
});
