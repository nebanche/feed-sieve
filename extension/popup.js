import { readSettings } from './config.js';
import { $, method, report, updateSummary } from './ui.js';

async function render() {
  const settings = await readSettings();
  $('enabled').checked = settings.enabled;
  $('enabled').disabled = false;
  $('scope').textContent = (settings.enabled ? 'For You' + (settings.following ? ' + Following' : '') : 'Paused') + ' · ' + method(settings);
  const health = await chrome.runtime.sendMessage({ type: 'health' });
  report(health?.error ? health.error + '. Affected posts were shown.' : '');
  await updateSummary();
}

$('enabled').onchange = async () => {
  $('enabled').disabled = true;
  const settings = await readSettings();
  settings.enabled = $('enabled').checked;
  await chrome.storage.local.set({ settings });
  await render();
};
render().catch(() => report('Could not read extension data.'));
