// Limit provider calls across tabs. Only completed decisions are cached, and
// only in this worker's memory. A configuration change replaces the engine.
const unavailable = { hide: false, source: 'system', score: null, reason: 'Not screened' };

export function createEngine(settings, judge, record) {
  const lifetime = new AbortController();
  const cache = new Map();
  const pending = new Map();
  const latest = new Map();
  const queue = [];
  let running = 0;

  function pump() {
    while (running < 6 && queue.length) {
      const { post, key, signal, resolve } = queue.shift();
      running++;
      run(post, key, signal).then(result => {
        running--;
        pending.delete(key);
        if (latest.get(post.id) === key) latest.delete(post.id);
        resolve(result);
        pump();
      });
    }
  }

  async function run(post, key, signal) {
    try {
      signal.throwIfAborted();
      const result = await judge(post, settings, signal);
      signal.throwIfAborted();
      if (!result.error) {
        cache.set(key, result);
        if (cache.size > 512) cache.delete(cache.keys().next().value);
      }
      // A quote or a card can finish loading during a previous request.
      if (settings.archive && latest.get(post.id) === key) {
        // Storage failures must never block or reverse the on-screen decision.
        record({ ...post, ...result, at: Date.now() }).catch(() => {
          console.warn('Feed Sieve could not write to the local archive.');
        });
      }
      return result;
    } catch {
      return { ...unavailable, error: 'Screening interrupted or timed out.' };
    }
  }

  function screen(post) {
    if (!settings.enabled || lifetime.signal.aborted) return unavailable;
    const key = JSON.stringify([post.id, post.handle, post.text, post.media]);
    if (cache.has(key)) return cache.get(key);
    if (pending.has(key)) return pending.get(key);
    if (queue.length >= 48) return { ...unavailable, error: 'Screening queue full.' };

    const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(9000)]);
    const promise = new Promise(resolve => queue.push({ post, key, signal, resolve }));
    pending.set(key, promise);
    latest.set(post.id, key);
    pump();
    return promise;
  }

  return { screen, stop: () => lifetime.abort() };
}
