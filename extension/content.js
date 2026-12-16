(() => {
  const TWEET = 'article[data-testid="tweet"]';
  const rows = new Map();
  let settings;
  let revision = 0;
  let column;
  let mode;

  // X renders emoji as images, including inside links and hashtags.
  function textOf(node) {
    if (node.nodeType === Node.TEXT_NODE) return node.data;
    if (node.tagName === 'BR') return '\n';
    if (node.tagName === 'IMG') return node.alt;
    const text = Array.from(node.childNodes, textOf).join('');
    return node.tagName === 'DIV' ? text + '\n' : text;
  }

  function readPost(article) {
    const link = article.querySelector('a[href*="/status/"] time')?.closest('a');
    if (link?.origin !== location.origin) return null;
    const match = link.pathname.match(/^\/(\w{1,15})\/status\/(\d+)(?:\/|$)/);
    if (!match) return null;
    const [, handle, id] = match;
    const parts = [];
    for (const block of article.querySelectorAll('[data-testid="tweetText"], [data-testid="card.wrapper"]')) {
      const text = textOf(block).trim();
      if (!text) continue;
      if (block.dataset.testid === 'card.wrapper') parts.push('Link: ' + text.replace(/\s+/g, ' '));
      else parts.push(parts.length ? 'Quote: ' + text : text);
    }
    for (const photo of article.querySelectorAll('[data-testid="tweetPhoto"] img[alt]')) {
      if (photo.alt && photo.alt !== 'Image') parts.push('Image: ' + photo.alt);
    }
    const video = article.querySelector('video, [data-testid="videoPlayer"], [data-testid="videoComponent"]');
    const media = video ? 'video' : article.querySelector('[data-testid="tweetPhoto"]') ? 'image' : 'none';
    return { id, handle, text: parts.join('\n').slice(0, 4000), media };
  }

  function reveal(article, row) {
    clearTimeout(row.delay);
    clearTimeout(row.timeout);
    row.notice?.remove();
    row.notice = null;
    article.removeAttribute('data-feed-sieve');
  }

  function collapse(article, row, reason) {
    const notice = document.createElement('div');
    notice.className = 'feed-sieve-notice';
    const label = document.createElement('span');
    label.textContent = 'Feed Sieve · ' + (reason || 'Filtered post');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Show once';
    button.addEventListener('click', event => {
      event.stopPropagation();
      row.shown = true;
      reveal(article, row);
      article.focus({ preventScroll: true });
    });
    notice.append(label, button);
    row.notice = notice;
    article.before(notice);
    article.dataset.feedSieve = 'hidden';
  }

  function inspect(article) {
    // Nested quoted articles are part of the enclosing post.
    if (article.parentElement?.closest(TWEET)) return;
    const previous = rows.get(article);
    const post = mode === 'ready' ? readPost(article) : null;
    const key = JSON.stringify(post);
    if (previous?.key === key || (previous?.shown && previous.id === post?.id)) {
      if (previous.notice && article.previousSibling !== previous.notice) article.before(previous.notice);
      return;
    }

    if (previous) reveal(article, previous);
    const row = { key, id: post?.id };
    rows.set(article, row);
    article.dataset.feedSieve = 'pending';
    // Ads and partially mounted articles can lack a permalink.
    if (!post && mode === 'ready') {
      row.timeout = setTimeout(() => reveal(article, row), 350);
      return;
    }

    row.timeout = setTimeout(() => {
      row.expired = true;
      reveal(article, row);
    }, 12000);
    if (!post) return;

    // Let X finish mounting text, cards and media while the row is masked.
    row.delay = setTimeout(async () => {
      let verdict;
      try {
        verdict = await chrome.runtime.sendMessage({ type: 'judge', post });
      } catch {
        // The worker can disappear during an extension update.
      }
      // A virtualized article may now contain an entirely different post.
      if (rows.get(article) !== row || row.expired) return;
      clearTimeout(row.timeout);
      if (verdict?.hide === true && !verdict.error) collapse(article, row, verdict.reason);
      else reveal(article, row);
    }, 50);
  }

  function sync(changes) {
    const home = /^\/home\/?$/.test(location.pathname) && settings?.enabled !== false;
    const primary = home && document.querySelector('[data-testid="primaryColumn"]');
    const list = primary && primary.querySelector('[role="tablist"]');
    const tabs = list ? [...list.querySelectorAll('[role="tab"]')] : [];
    const index = tabs.findIndex(tab => tab.getAttribute('aria-selected') === 'true');
    let next = 'off';
    if (primary && index < 2) {
      if (index < 0 || !settings) next = 'waiting';
      else if (index === 0 || settings.following) next = 'ready';
    }
    if (mode !== next || column !== primary || !changes) {
      for (const [article, row] of rows) reveal(article, row);
      rows.clear();
      mode = next;
      column = primary;
      if (mode !== 'off') column.querySelectorAll(TWEET).forEach(inspect);
      return;
    }
    if (mode === 'off') return;

    // Ignore activity outside the timeline. Only re-read changed
    // articles, and discard detached rows so an infinite feed stays bounded.
    const dirty = new Set();
    for (const change of changes) {
      const target = change.target.nodeType === Node.ELEMENT_NODE ? change.target : change.target.parentElement;
      if (!column.contains(target)) continue;
      const article = target.closest(TWEET);
      if (article) {
        dirty.add(article.parentElement.closest(TWEET) || article);
        continue;
      }
      for (const node of change.addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        if (node.matches(TWEET)) dirty.add(node);
        else node.querySelectorAll(TWEET).forEach(item => dirty.add(item));
      }
    }
    for (const [article, row] of rows) {
      if (!column.contains(article) || !article.matches(TWEET) || article.parentElement.closest(TWEET)) {
        reveal(article, row);
        rows.delete(article);
      } else if (row.notice && article.previousSibling !== row.notice) dirty.add(article);
    }
    for (const article of dirty) if (column.contains(article)) inspect(article);
  }

  async function refresh() {
    const version = ++revision;
    let config;
    try {
      config = await chrome.runtime.sendMessage({ type: 'settings' });
    } catch {
      // Fail open if the extension context was invalidated.
    }
    if (version !== revision) return;
    settings = config?.enabled ? config : { enabled: false };
    sync();
  }

  new MutationObserver(sync).observe(document, {
    childList: true, subtree: true, characterData: true,
    attributeFilter: ['aria-selected', 'data-testid', 'href', 'alt'],
  });
  window.navigation?.addEventListener('currententrychange', () => sync());
  window.addEventListener('popstate', () => sync());
  chrome.runtime.onMessage.addListener(message => {
    if (message.type === 'refresh') refresh();
  });
  sync();
  refresh();
})();
