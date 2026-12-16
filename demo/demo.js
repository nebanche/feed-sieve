// Exercise the real content script, local judge, and archive on synthetic X markup.
import { defaults } from './config.js';
import { createEngine } from './engine.js';
import { localJudge } from './judges.js';
import { record } from './archive.js';

history.replaceState(null, '', '/home');
const settings = { ...defaults, ...JSON.parse(sessionStorage.getItem('demo')) };
const engine = createEngine(settings, localJudge, record);
let refresh;
globalThis.chrome ??= {};
chrome.runtime = {
  onMessage: { addListener: fn => { refresh = () => fn({ type: 'refresh' }); } },
  sendMessage: async ({ type, post }) => type === 'settings' ? { ...settings } : engine.screen(post),
};
const samples = [
  ['Maya Finch', 'mayaf', 'I tried photographing the same street at noon for a year. The biggest change was how much shade one new tree made.'],
  ['Replay', 'replay', 'Wait for it… you won’t believe what happens next!', true],
  ['Eli Rhodes', 'elir', 'A small improvement to our map renderer today. Reusing labels between frames took the median redraw from 18 ms to 6 ms.'],
  ['Daily Poll', 'daily', 'Like if you agree! Reply YES to get the full list.'],
  ['Ada Reed', 'areed', 'How do you decide when a side project is finished? I usually stop when I’ve answered the question that got me started.'],
];
const section = document.querySelector('section');
samples.forEach(([name, handle, text, video], i) => {
  const cell = document.createElement('div');
  cell.innerHTML = `<article data-testid="tweet" tabindex="0"><b>${name}</b> <span>@${handle} · </span>
    <a href="/${handle}/status/${i + 1}"><time>${i + 1}m</time></a>
    <div data-testid="tweetText">${text}</div>
    ${video ? '<div data-testid="videoPlayer">Sample video</div>' : ''}
  </article>`;
  cell.querySelector('a').onclick = event => event.preventDefault();
  section.append(cell);
});
await import('./content.js');
section.hidden = false;
const tabs = document.querySelectorAll('[role=tab]');
for (const tab of tabs) tab.onclick = () => {
  for (const item of tabs) item.setAttribute('aria-selected', item === tab);
};
const pause = document.querySelector('#pause');
pause.textContent = settings.enabled ? 'Pause filter' : 'Resume filter';
pause.onclick = event => {
  settings.enabled = !settings.enabled;
  const { enabled, following, archive } = settings;
  sessionStorage.setItem('demo', JSON.stringify({ enabled, following, archive }));
  event.target.textContent = settings.enabled ? 'Pause filter' : 'Resume filter';
  refresh();
};
