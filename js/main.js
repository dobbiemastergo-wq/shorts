// Starts the app: icons, steering, sidebar, sync, onboarding or the feed.
import { S, quotaUsed, CHIPS } from './core/store.js';
import Algo from './engine/algo.js';
import { feed, setSteer, clearSteer, pool, hist, sess } from './core/feed.js';
import * as sync from './core/sync.js';
import * as subs from './core/subs.js';
import * as player from './ui/player.js';
import * as viewer from './ui/viewer.js';
import './ui/panels.js';
import './ui/sheets.js';
import './ui/install.js';
import { setup } from './ui/onboarding.js';
import { $, esc, ICON, ago, toast, isDesktop } from './ui/dom.js';
import { app } from './ui/app.js';

// icons
for (const el of document.querySelectorAll('[data-icon]')) el.insertAdjacentHTML('afterbegin', ICON[el.dataset.icon] || '');

/* ----- steering: "show me more of X" for this session ----- */
async function steerTo(q) {
  q = (q || '').trim().toLowerCase(); if (!q) return;
  $('steerModal').hidden = true; $('steerIn').value = ''; $('steerIn').blur();
  toast('Finding ' + q + ' Shorts…');
  await setSteer(q);
  refreshChrome();
  toast('Steering toward ' + q);
  viewer.next();
}
app.steerTo = steerTo;
app.steer = () => {
  if (isDesktop()) { $('steerIn').focus(); return; }
  const top = Object.entries(S.w).filter(([, v]) => v > 0.2).sort((a, b) => b[1] - a[1]).slice(0, 6).map(x => x[0]);
  const sug = [...new Set([...top, ...CHIPS.filter(c => !top.includes(c)).sort(() => Math.random() - 0.5).slice(0, 6)])];
  $('steerSug').innerHTML = sug.map(s => `<button type="button" class="chip" data-s="${esc(s)}">${esc(s)}</button>`).join('');
  $('steerSug').querySelectorAll('.chip').forEach(b => b.onclick = () => steerTo(b.dataset.s));
  $('steerModal').hidden = false; $('steerIn2').value = '';
  setTimeout(() => $('steerIn2').focus(), 50);
};
$('steerForm').onsubmit = e => { e.preventDefault(); steerTo($('steerIn').value); };
$('steerForm2').onsubmit = e => { e.preventDefault(); steerTo($('steerIn2').value); };
$('steerSearch').onclick = () => { const q = $('steerIn2').value; $('steerModal').hidden = true; app.openSearch(q); };
$('steerX').onclick = () => { clearSteer(); refreshChrome(); toast('Back to your normal feed'); };
$('tSteer').onclick = () => app.steer();
$('tMenu').onclick = () => app.open(subs.newCount() ? 'subs' : undefined);
document.body.classList.toggle('clean', S.set.clean !== false);

/* ----- sidebar footer and steer chip ----- */
function refreshChrome() {
  const n = subs.newCount();
  $('navBadge').hidden = !n; $('navBadge').textContent = n > 99 ? '99+' : n;
  $('menuDot').hidden = !n;
  $('steerChip').hidden = !feed.steer;
  $('steerTxt').textContent = feed.steer ? feed.steer.q : '';
  const used = quotaUsed(), Y = sync.Y;
  $('sideFoot').innerHTML = `
    <div class="meter" title="${used.toLocaleString()} of 10,000 API units used today"><i style="width:${Math.min(100, used / 100)}%"></i></div>
    <small>${Math.round(used / 100)}% of today’s API quota</small>
    <small class="sync ${Y.token ? (Y.err ? 'bad' : 'ok') : ''}">${Y.token ? (Y.err ? 'Sync problem' : 'Synced ' + ago(Y.ok)) : 'Sync is off'}</small>
    <button class="link" id="kHelp">Keyboard shortcuts <kbd>?</kbd></button>`;
  $('kHelp').onclick = () => { $('keysModal').hidden = false; };
}
app.refreshChrome = refreshChrome;
setInterval(() => { if (!document.hidden) refreshChrome(); }, 30000);

sync.onSync(changed => { refreshChrome(); if (changed) toast('Synced from your other device'); });

/* ----- start ----- */
let started = false;
app.startFeed = async () => {
  $('onb').hidden = true; $('app').hidden = false;
  refreshChrome();
  if (started) { if (feed.idx < 0) viewer.show(0); return; }
  started = true;
  $('status').hidden = false; $('status').textContent = 'Loading player…';
  await player.init({ playing: viewer.onPlaying, ended: viewer.onEnded, error: viewer.onError });
  viewer.show(0);
  // check followed channels for new Shorts now and then (2 quota units per channel, each at most hourly)
  setTimeout(() => subs.refresh(12).then(refreshChrome), 5000);
  setInterval(() => { if (!document.hidden) subs.refresh(12).then(refreshChrome); }, 20 * 60000);
};

/* ----- break reminder ----- */
let watchedFor = 0;
setInterval(() => {
  if (document.hidden || $('app').hidden || app.paused || !S.set.breakMin) return;
  watchedFor += 10;
  if (watchedFor < S.set.breakMin * 60) return;
  watchedFor = 0;
  viewer.pauseForPanel(true);
  $('breakTitle').textContent = `You’ve been scrolling for ${S.set.breakMin >= 60 ? S.set.breakMin / 60 + ' hour' : S.set.breakMin + ' minutes'}`;
  $('breakModal').hidden = false;
}, 10000);
$('breakGo').onclick = () => { $('breakModal').hidden = true; viewer.pauseForPanel(false); };
$('breakStop').onclick = () => { $('breakModal').hidden = true; app.pausedByPanel = false; $('paused').hidden = false; toast('Paused. Tap the video when you’re back'); };

(async () => {
  if (sync.Y.token) { try { await sync.sync(); } catch (e) { /* offline: carry on with local data */ } }
  if (S.key && (S.seeds.length || Object.keys(S.w).length)) app.startFeed();
  else setup();
})();

// for debugging from the console
window.__shortsDebug = { S, Algo, pool, hist, sess, feed };
