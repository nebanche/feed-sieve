import { record } from './archive.js';
import { readSettings } from './config.js';
import { createEngine } from './engine.js';
import { judge } from './judges.js';

// Restrict settings (including API keys) to the worker and extension pages.
const locked = chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
async function start() {
  await locked;
  const settings = await readSettings();
  return { settings, engine: createEngine(settings, judge, record), lastError: '' };
}
let current = start();

chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== 'local' || !changes.settings) return;
  const previous = current;
  current = start();
  (await previous).engine.stop();
  const tabs = await chrome.tabs.query({ url: 'https://x.com/*' });
  for (const tab of tabs) {
    chrome.tabs.sendMessage(tab.id, { type: 'refresh' }).catch(() => {
      // Tabs opened before installation have no receiver until reloaded.
    });
  }
});

function valid(post) {
  return post && typeof post.id === 'string' && /^\d{1,22}$/.test(post.id)
    && typeof post.handle === 'string' && /^[a-z0-9_]{0,20}$/i.test(post.handle)
    && typeof post.text === 'string' && post.text.length <= 4000
    && ['none', 'image', 'video'].includes(post.media);
}

async function respond(message, sender) {
  const state = await current;
  const { settings, engine } = state;
  const trusted = sender.url?.startsWith(chrome.runtime.getURL(''));
  if (trusted && message.type === 'health') return { error: state.lastError };
  if (trusted && message.type === 'preview' && valid(message.post)) {
    return judge(message.post, settings, AbortSignal.timeout(9000));
  }
  if (sender.origin !== 'https://x.com' || sender.frameId !== 0) return null;
  if (message.type === 'settings') {
    return { enabled: settings.enabled, following: settings.following };
  }
  if (message.type === 'judge' && valid(message.post)) {
    const { id, handle, text, media } = message.post;
    const result = await engine.screen({ id, handle, text, media });
    if (result.error) state.lastError = result.error;
    return result;
  }
  return null;
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  respond(message, sender).then(reply, () => reply(null));
  return true;
});
