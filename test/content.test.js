import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate as flush } from 'node:timers/promises';
import test from 'node:test';
import { JSDOM } from 'jsdom';

const script = readFileSync(new URL('../extension/content.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../extension/content.css', import.meta.url), 'utf8');
const hide = { hide: true, reason: 'Engagement bait', score: null, source: 'local' };
const tweet = `<article data-testid="tweet" tabindex="0">
  <a href="/person_1/status/1999999999999999999"><time>1m</time></a>
  <div data-testid="tweetText">Caption <img alt="👀"><br>more</div>
</article>`;

function page(t, { selected = 0, path = '/home', settings = { enabled: true } } = {}) {
  const { window } = new JSDOM(`<style>${css}</style>
    <div data-testid="primaryColumn">
      <div role="tablist">
        ${[0, 1, 2].map(i => `<div role="tab" aria-selected="${selected === i}"></div>`).join('')}
      </div>
      <section>${tweet}</section>
    </div>
    <aside>${tweet}</aside>`, { url: 'https://x.com' + path, runScripts: 'outside-only' });
  t.after(async () => {
    window.document.body.replaceChildren();
    await flush();
    window.close();
  });
  const { document } = window;
  const article = document.querySelector('section article');
  const requests = [];
  let listener;
  window.chrome = { runtime: {
    async sendMessage(message) {
      if (message.type === 'settings') return settings;
      const request = Promise.withResolvers();
      requests.push({ ...request, post: structuredClone(message.post) });
      return request.promise;
    },
    onMessage: { addListener(fn) { listener = fn; } },
  } };

  // Drive only content-script timers. MutationObserver runs normally.
  const timers = new Map();
  window.setTimeout = (fn, ms) => { timers.set(fn, ms); return fn; };
  window.clearTimeout = fn => timers.delete(fn);
  async function advance(ms = 50) {
    await flush();
    for (const [fn, delay] of [...timers]) {
      if (delay <= ms && timers.delete(fn)) fn();
    }
    await flush();
  }
  window.eval(script);
  return { window, document, article, advance, requests,
    refresh(config) { settings = config; listener({ type: 'refresh' }); },
    select(index) {
      document.querySelectorAll('[role="tab"]').forEach((tab, i) => tab.setAttribute('aria-selected', i === index));
    },
  };
}

test('masks before settings resolve, then collapses and reveals exactly once', async t => {
  const config = Promise.withResolvers();
  const { article, requests, window, document, advance } = page(t, { settings: config.promise });
  assert.equal(window.getComputedStyle(article).visibility, 'hidden');
  assert.equal(document.querySelector('aside article').dataset.feedSieve, undefined);
  await advance();
  assert.equal(requests.length, 0);
  config.resolve({ enabled: true });
  await advance();
  assert.equal(article.dataset.feedSieve, 'pending');
  requests[0].resolve(hide);
  await advance();
  assert.equal(window.getComputedStyle(article).display, 'none');
  const notice = article.previousElementSibling;
  assert.match(notice.textContent, /Engagement bait/);
  const button = notice.querySelector('button');
  assert.equal(button.textContent, 'Show once');
  button.click();
  article.querySelector('[data-testid="tweetText"]').append(' edited');
  await advance();
  assert.equal(document.activeElement, article);
  assert.equal(notice.isConnected, false);
  assert.equal(article.dataset.feedSieve, undefined);
  assert.equal(requests.length, 1);
});

test('reads dynamic posts, quotes, card, alt text and media without counts', async t => {
  const { article, requests, advance } = page(t);
  await advance();
  article.insertAdjacentHTML('afterend', tweet);
  const added = article.nextElementSibling;
  added.insertAdjacentHTML('beforeend', `
    <article data-testid="tweet">
      <a href="/quoted/status/33"><time>2m</time></a>
      <div data-testid="tweetText">another post</div>
    </article>
    <div data-testid="card.wrapper"><div>site</div><div>a headline</div></div>
    <div data-testid="tweetPhoto"><img alt="a tree"></div>
    <button>45 likes</button>`);
  await flush();
  assert.equal(added.dataset.feedSieve, 'pending');
  await advance();
  assert.deepEqual(requests[1].post, {
    id: '1999999999999999999', handle: 'person_1', media: 'image',
    text: 'Caption 👀\nmore\nQuote: another post\nLink: site a headline\nImage: a tree',
  });
  added.querySelector('button').textContent = '46 likes';
  added.querySelector('time').textContent = '2m';
  await advance();
  assert.equal(requests.length, 2);
  added.append(added.ownerDocument.createElement('video'));
  await advance();
  assert.equal(requests[2].post.media, 'video');
});

test('waits for tabs and late hydration, sends only the final bounded text', async t => {
  const { article, advance, requests, select } = page(t, { selected: -1 });
  await advance();
  assert.equal(article.dataset.feedSieve, 'pending');
  assert.equal(requests.length, 0);
  const link = article.querySelector('a');
  link.remove();
  select(0);
  await advance();
  assert.equal(article.dataset.feedSieve, 'pending');
  article.prepend(link);
  await flush();
  article.querySelector('[data-testid="tweetText"]').textContent = 'x'.repeat(5000);
  await advance();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].post.text, 'x'.repeat(4000));
});

test('ignores late replies for reused and removed articles', async t => {
  const { article, requests, document, advance } = page(t);
  await advance();
  article.querySelector('a').href = '/new/status/42';
  article.querySelector('[data-testid="tweetText"]').textContent = 'new';
  await advance();
  assert.equal(requests[1].post.id, '42');
  requests[1].resolve({ hide: false });
  requests[0].resolve(hide);
  await advance();
  assert.equal(article.dataset.feedSieve, undefined);
  article.querySelector('a').href = '/other/status/43';
  await advance();
  requests[2].resolve(hide);
  await advance();
  assert.equal(article.dataset.feedSieve, 'hidden');
  article.remove();
  await advance();
  assert.equal(document.querySelector('.feed-sieve-notice'), null);
  assert.equal(article.dataset.feedSieve, undefined);
});

test('honors Following opt-in, pause and other Home tabs', async t => {
  const { article, requests, advance, select, refresh } = page(t, { selected: 1 });
  await advance();
  assert.equal(requests.length, 0);
  assert.equal(article.dataset.feedSieve, undefined);
  refresh({ enabled: true, following: true });
  await advance();
  requests[0].resolve(hide);
  await advance();
  assert.equal(article.dataset.feedSieve, 'hidden');
  select(2);
  await advance();
  assert.equal(article.dataset.feedSieve, undefined);
  select(0);
  await advance();
  assert.equal(requests.length, 2);
  refresh({ enabled: false });
  await advance();
  requests[1].resolve(hide);
  await advance();
  assert.equal(article.dataset.feedSieve, undefined);
});

test('leaves detail pages alone and follows SPA navigation', async t => {
  const { window, article, requests, advance } = page(t, { path: '/person_1/status/1' });
  await advance();
  assert.equal(requests.length, 0);
  for (const path of ['/home', '/person_1']) {
    window.history.pushState({}, '', path);
    window.dispatchEvent(new window.PopStateEvent('popstate'));
    await advance();
    assert.equal(article.dataset.feedSieve, path === '/home' ? 'pending' : undefined);
  }
  assert.equal(requests.length, 1);
});

test('fails open on timeout, worker errors, and missing permalinks', async t => {
  const { article, requests, advance } = page(t);
  await advance();
  await advance(12000);
  assert.equal(article.dataset.feedSieve, undefined);
  requests[0].resolve(hide);
  await advance();
  assert.equal(article.dataset.feedSieve, undefined);
  article.querySelector('a').href = '/other/status/123';
  await advance();
  requests[1].reject(new Error('Extension context invalidated'));
  await advance();
  assert.equal(article.dataset.feedSieve, undefined);
  article.querySelector('a').remove();
  await advance(350);
  assert.equal(requests.length, 2);
  assert.equal(article.dataset.feedSieve, undefined);
});
