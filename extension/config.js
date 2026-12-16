// The judge question in https://x.com/maxbittker/status/2132919202591781021
export const defaults = {
  enabled: true,
  following: false,
  archive: true,
  provider: 'local',
  prompt: 'Is this low-value entertainment content posted for engagement: viral clips, reposted TikToks/Reels, memes, fights, freakouts, pranks, dating or sexual drama, gossip, celebrity or streamer clips, movie/TV clips, racist humor, or random viral filler, rather than someone sharing their own thoughts, work, news, analysis or ideas?',
  threshold: 0.8,
  jevKey: '',
  pangram: false,
  pangramKey: '',
};

export async function readSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return { ...defaults, ...settings };
}

export function originsFor(settings) {
  const origins = [];
  if (settings.provider === 'jev') origins.push('https://api.typesafe.ai/*');
  if (settings.pangram) origins.push('https://text.external-api.pangram.com/*');
  return origins;
}
