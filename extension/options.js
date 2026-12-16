import { defaults, originsFor, readSettings } from './config.js';
import { list, remove, clear } from './archive.js';
import { localJudge } from './judges.js';
import { $, describe, method, report, updateSummary } from './ui.js';

const preview = !globalThis.chrome?.runtime?.id;
const form = $('settings');
let saved = preview ? { ...defaults, ...JSON.parse(sessionStorage.getItem('demo')) } : await readSettings();

function fields() {
  const jev = form.elements.provider.value === 'jev';
  $('jevFields').hidden = !jev;
  $('localNote').hidden = jev;
  $('pangramFields').hidden = !$('pangram').checked;
  $('percent').textContent = $('threshold').value + '%';
}

function populate() {
  for (const key of ['enabled', 'following', 'pangram']) $(key).checked = saved[key];
  $('archiveOn').checked = saved.archive;
  for (const key of ['prompt', 'jevKey', 'pangramKey']) $(key).value = saved[key];
  $('threshold').value = Math.round(saved.threshold * 100);
  form.elements.provider.value = saved.provider;
  $('testNote').textContent = 'Uses saved settings (' + method(saved) + '). Tests stay out of your archive.';
  $('save').disabled = true;
  $('result').textContent = '';
  fields();
}

function dirty() {
  fields();
  $('save').disabled = false;
  $('status').textContent = '';
}

form.oninput = dirty;
$('reset').onclick = () => {
  $('prompt').value = defaults.prompt;
  dirty();
};
form.onsubmit = async event => {
  event.preventDefault();
  const settings = {
    enabled: $('enabled').checked, following: $('following').checked,
    archive: $('archiveOn').checked, pangram: $('pangram').checked,
    provider: form.elements.provider.value,
    prompt: $('prompt').value.trim() || defaults.prompt,
    threshold: Number($('threshold').value) / 100,
    jevKey: form.elements.provider.value === 'jev' ? $('jevKey').value.trim() : '',
    pangramKey: $('pangram').checked ? $('pangramKey').value.trim() : '',
  };
  const status = $('status');
  if (preview && originsFor(settings).length) {
    status.textContent = 'Load the extension to use external services.';
    return;
  }
  if (settings.provider === 'jev' && !settings.jevKey) {
    status.textContent = 'Enter your Jev key first.';
    $('jevKey').focus();
    return;
  }
  if (settings.pangram && !settings.pangramKey) {
    status.textContent = 'Enter your Pangram key first.';
    $('pangramKey').focus();
    return;
  }
  try {
    const origins = originsFor(settings);
    if (origins.length && !await chrome.permissions.request({ origins })) {
      status.textContent = 'Provider access denied. No settings changed.';
      return;
    }
    if (preview) {
      const { enabled, following, archive } = settings;
      sessionStorage.setItem('demo', JSON.stringify({ enabled, following, archive }));
    } else {
      await chrome.storage.local.set({ settings });
      const disabled = originsFor(saved).filter(url => !origins.includes(url));
      if (disabled.length) await chrome.permissions.remove({ origins: disabled });
    }
    saved = settings;
    populate();
    status.textContent = preview ? 'Applied in preview' : 'Settings saved';
  } catch {
    status.textContent = 'Could not update settings. Reload to check.';
  }
};

$('tester').onsubmit = async event => {
  event.preventDefault();
  const post = { id: '0', handle: 'sample', text: $('sample').value, media: $('media').value };
  $('check').disabled = true;
  $('result').textContent = 'Checking…';
  try {
    const result = preview ? localJudge(post) : await chrome.runtime.sendMessage({ type: 'preview', post });
    $('result').dataset.state = result.hide || result.error ? 'hidden' : 'kept';
    $('result').textContent = describe(result);
  } catch {
    $('result').textContent = 'Could not run the test.';
  } finally {
    $('check').disabled = false;
  }
};

function element(tag, text, className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

function entry(item) {
  const row = document.createElement('article');
  const header = element('div', '', 'line');
  const link = element('a', '@' + item.handle + ' ↗', 'link');
  link.href = 'https://x.com/i/status/' + item.id;
  link.target = '_blank';
  link.rel = 'noreferrer';
  header.append(preview ? element('b', '@' + item.handle) : link,
    element('time', new Date(item.at).toLocaleString(), 'meta'));
  const footer = element('div', '', 'line');
  const forget = element('button', 'Remove', 'link');
  forget.onclick = async () => {
    await remove(item.id);
    row.remove();
    if (!$('entries').childElementCount) await load();
  };
  footer.append(element('span', describe(item), 'meta'), forget);
  row.append(header, element('p', item.text || '[' + item.media + ']'), footer);
  return row;
}

let cursor;
let version = 0;
async function load(append = false) {
  const generation = ++version;
  $('more').hidden = true;
  const page = await list({
    query: $('search').value, filter: $('show').value, before: append ? cursor : undefined,
  });
  if (version !== generation) return;
  if (!append) $('entries').replaceChildren();
  $('entries').append(...page.items.map(entry));
  if (!$('entries').childElementCount) {
    const message = $('search').value || $('show').value !== 'all'
      ? 'No matching posts.' : 'No posts yet. Screened posts appear here when archiving is on.';
    $('entries').append(element('p', message, 'empty'));
  }
  cursor = page.next;
  $('more').hidden = cursor === null;
}

let timer;
$('search').oninput = () => {
  clearTimeout(timer);
  timer = setTimeout(load, 180);
};
$('show').onchange = () => load();
$('more').onclick = () => load(true);
$('clear').onclick = async () => {
  if (!confirm('Delete every post in the local archive? This cannot be undone.')) return;
  await clear();
  await load();
};
$('export').onclick = async () => {
  const { items } = await list({ limit: 5000 });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(items, null, 2)], { type: 'application/json' }));
  link.download = 'feed-sieve-' + new Date().toISOString().slice(0, 10) + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
};

async function route() {
  const archive = location.hash === '#archive';
  $('archive').hidden = !archive;
  $('filter').hidden = archive;
  for (const a of document.querySelectorAll('nav a')) {
    if (a.hash === (archive ? '#archive' : '#filter')) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  try {
    if (archive) await load();
    else await updateSummary();
  } catch {
    report('Your local archive could not be opened.');
  }
}

if (preview) {
  $('demo').hidden = false;
  const back = document.querySelector('.out');
  back.textContent = 'Sample timeline →';
  back.href = '/home';
  back.removeAttribute('target');
  for (const id of ['jevKey', 'pangramKey']) {
    $(id).disabled = true;
    $(id).placeholder = 'Available in the extension';
  }
} else {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.settings) return;
    saved = changes.settings.newValue ?? defaults;
    populate();
  });
}
populate();
window.addEventListener('hashchange', route);
window.addEventListener('focus', route);
route();
