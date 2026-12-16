import { stats } from './archive.js';

export const $ = id => document.getElementById(id);

export function report(message) {
  $('error').textContent = message;
  $('error').hidden = !message;
}

export async function updateSummary() {
  const { total, hidden } = await stats();
  const percent = total ? Math.round(100 * hidden / total) : 0;
  $('ratio').textContent = percent + '%';
  document.querySelector('.meter i').style.width = percent + '%';
  $('counts').textContent = total ? hidden.toLocaleString() + ' hidden out of ' + total.toLocaleString() + ' archived' : 'No archived posts yet';
}

export function method(settings) {
  return (settings.provider === 'jev' ? 'Jev' : 'Local rules') + (settings.pangram ? ' + Pangram' : '');
}

export function describe(item) {
  if (item.error) return 'Kept · ' + item.error;
  const name = { jev: 'Jev', pangram: 'Pangram', local: 'Local rules' }[item.source];
  const score = item.score == null ? '' : ' ' + Math.round(item.score * 100) + '%';
  return [item.hide ? 'Hidden' : 'Kept', item.reason, name + score].filter(Boolean).join(' · ');
}
