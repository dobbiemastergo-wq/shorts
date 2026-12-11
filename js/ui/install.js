// "Install app": registers the service worker and keeps the browser's install prompt for the Settings button.
let deferred = null;
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const ios = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; });
addEventListener('appinstalled', () => { deferred = null; });

/** What Settings should offer: 'installed', 'prompt' (a button works), 'ios' (show steps) or 'manual'. */
export function installState() {
  if (standalone()) return 'installed';
  if (deferred) return 'prompt';
  return ios() ? 'ios' : 'manual';
}
export async function install() {
  if (!deferred) return false;
  deferred.prompt();
  const { outcome } = await deferred.userChoice;
  deferred = null;
  return outcome === 'accepted';
}
