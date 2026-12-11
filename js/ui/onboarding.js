// First-run setup, in small steps: welcome → key (or sync) → interests → optional boost.
import { S, save, CHIPS } from '../core/store.js';
import Algo from '../engine/algo.js';
import { checkKey, details } from '../core/youtube.js';
import { importHistory } from '../core/takeout.js';
import { resetQueue } from '../core/feed.js';
import * as sync from '../core/sync.js';
import { $, esc, ICON } from './dom.js';
import { app } from './app.js';
import { pauseForPanel } from './viewer.js';

const el = $('onb');
const STEPS = ['welcome', 'key', 'topics', 'boost'];
let step = 'welcome', single = false;
const picked = new Set();

/** Open setup. With a step name it shows only that step, then goes back to the feed. */
export function setup(only) {
  single = !!only && !!S.key;
  step = only || 'welcome';
  picked.clear(); S.seeds.forEach(s => picked.add(s));
  el.hidden = false;
  if (only) pauseForPanel(true); else $('app').hidden = true;
  render();
}
app.setup = setup;

function finish() {
  el.hidden = true;
  if (single) { resetQueue(); pauseForPanel(false); }
  app.startFeed();
}

function frame(inner, { back = true, dots = true } = {}) {
  const i = STEPS.indexOf(step);
  el.innerHTML = `<div class="onb-in">
    <div class="onb-top">${back && (i > 0 || single) ? `<button class="iconbtn" id="oBack" aria-label="Back">${ICON.back}</button>` : '<span></span>'}
    ${dots && !single ? `<div class="dots" aria-hidden="true">${STEPS.map((s, j) => `<i class="${j <= i ? 'on' : ''}"></i>`).join('')}</div>` : ''}<span></span></div>
    ${inner}</div>`;
  if ($('oBack')) $('oBack').onclick = () => { if (single) { el.hidden = true; pauseForPanel(false); app.startFeed(); } else { step = STEPS[i - 1]; render(); } };
  el.scrollTop = 0;
}
const go = s => { step = s; render(); };
const err = t => { const e = $('oErr'); if (e) e.textContent = t || ''; };

function render() { ({ welcome, key, topics, boost })[step](); }

function welcome() {
  frame(`<div class="hero"><span class="logo big" aria-hidden="true"></span>
    <h1>Your feed,<br><em>your rules.</em></h1>
    <p class="lead">Swipe through Shorts. Every watch, rewatch, like and skip trains a recommender that lives on your device, not in someone’s ad system.</p></div>
    <ul class="perks">
      <li>${ICON.spark}<span><b>Learns fast</b>A few minutes of scrolling and it knows what you like.</span></li>
      <li>${ICON.steer}<span><b>You can steer it</b>Type a topic and the feed leans that way.</span></li>
      <li>${ICON.user}<span><b>Private</b>Your taste is saved in this browser, and synced only if you turn it on.</span></li>
    </ul>
    <button class="btn primary wide" id="oGo">Get started</button>
    ${location.protocol === 'file:' ? '<p class="err">Heads up: videos won’t play from a downloaded file. Use the hosted site instead.</p>' : ''}`, { back: false });
  $('oGo').onclick = () => go('key');
}

function key() {
  frame(`<h2>Connect to YouTube</h2>
    <p class="lead">The feed uses a free YouTube API key that only you use. It takes about 3 minutes.</p>
    <label class="lbl" for="oKey">YouTube Data API key</label>
    <input id="oKey" type="text" autocomplete="off" spellcheck="false" placeholder="AIza…" value="${esc(S.key)}">
    <details class="how"><summary>How to get a free key</summary><ol>
      <li>Open <a href="https://console.cloud.google.com/apis/library/youtube.googleapis.com" target="_blank" rel="noopener">YouTube Data API v3</a> in Google Cloud. Create a project if it asks.</li>
      <li>Press <b>Enable</b>.</li>
      <li>Go to <b>Credentials → Create credentials → API key</b> and copy it here.</li>
    </ol>The free quota is enough for a few thousand Shorts a day.</details>
    <p class="err" id="oErr"></p>
    <button class="btn primary wide" id="oNext">${single ? 'Save' : 'Continue'}</button>
    ${single ? '' : `<div class="or"><span>or</span></div>
    <details class="how"><summary>Already using Scroll on another device?</summary>
      <p>Paste your GitHub sync token and everything comes over: key, likes and your algorithm.</p>
      <input id="oTok" type="text" autocomplete="off" spellcheck="false" placeholder="ghp_…">
      <button class="btn wide" id="oSync">Bring my feed over</button></details>`}`);
  $('oNext').onclick = async () => {
    const k = $('oKey').value.trim();
    if (!/^AIza[\w-]{30,}$/.test(k)) { err('That doesn’t look like an API key. It starts with AIza.'); return; }
    const b = $('oNext'); b.disabled = true; b.textContent = 'Checking…'; err('');
    try { await checkKey(k); save(); single ? finish() : go('topics'); }
    catch (e) { err('Google said: ' + e.message + '. Check the key and that YouTube Data API v3 is enabled.'); b.disabled = false; b.textContent = single ? 'Save' : 'Continue'; }
  };
  if ($('oSync')) $('oSync').onclick = async () => {
    const t = $('oTok').value; const b = $('oSync');
    if (!sync.looksLikeToken(t)) { err('That doesn’t look like a GitHub token. It starts with ghp_.'); return; }
    b.disabled = true; b.textContent = 'Connecting…'; err('');
    try {
      await sync.connect(t);
      if (!S.key) { sync.disconnect(); throw new Error('Connected, but no saved feed was found. Set this device up normally first, then turn on sync in Settings.'); }
      finish();
    } catch (e) { err(e.message); b.disabled = false; b.textContent = 'Bring my feed over'; }
  };
}

function topics() {
  const extra = S.seeds.filter(s => !CHIPS.includes(s));
  frame(`<h2>What are you into?</h2>
    <p class="lead">Pick a few to start. It’s only a starting point: what you actually watch matters much more.</p>
    <div class="chips big" id="oChips">${[...CHIPS, ...extra].map(c => `<button class="chip${picked.has(c) ? ' on' : ''}" data-c="${esc(c)}" aria-pressed="${picked.has(c)}">${esc(c)}</button>`).join('')}</div>
    <form class="inline" id="oAdd"><input id="oCustom" type="text" placeholder="Something else? e.g. f1, skateboarding"><button class="btn">Add</button></form>
    <p class="err" id="oErr"></p>
    <button class="btn primary wide" id="oNext">${single ? 'Save' : 'Continue'} <span class="count" id="oCount"></span></button>`);
  const count = () => { $('oCount').textContent = picked.size ? `(${picked.size})` : ''; };
  const bind = () => $('oChips').querySelectorAll('.chip').forEach(b => b.onclick = () => {
    const c = b.dataset.c; picked.has(c) ? picked.delete(c) : picked.add(c);
    b.classList.toggle('on', picked.has(c)); b.setAttribute('aria-pressed', picked.has(c)); count();
  });
  bind(); count();
  $('oAdd').onsubmit = e => {
    e.preventDefault();
    for (const t of $('oCustom').value.split(',').map(s => s.trim().toLowerCase()).filter(Boolean)) {
      if (!picked.has(t)) { picked.add(t); if (!$('oChips').querySelector(`[data-c="${CSS.escape(t)}"]`)) $('oChips').insertAdjacentHTML('beforeend', `<button class="chip on" data-c="${esc(t)}" aria-pressed="true">${esc(t)}</button>`); }
    }
    $('oCustom').value = ''; bind(); count();
  };
  $('oNext').onclick = () => {
    if (!picked.size && !Object.keys(S.w).length) { err('Pick at least one.'); return; }
    for (const s of picked) if (!S.seeds.includes(s)) S.w[s] = Math.max(S.w[s] || 0, 3);
    for (const s of S.seeds) if (!picked.has(s) && S.w[s] > 0) S.w[s] *= 0.4;
    S.seeds = [...picked];
    Algo.seedFromProfile(S, 0.35); save();
    single ? finish() : go('boost');
  };
}

function boost() {
  frame(`<h2>Give it a head start</h2>
    <p class="lead">Optional, but this makes the first minutes feel much more like your own feed.</p>
    <div class="opt"><h3>Shorts you already love</h3>
      <textarea id="oLinks" placeholder="Paste YouTube Shorts links, one per line"></textarea>
      <p class="hint">In the YouTube app: Share → Copy link.</p></div>
    <div class="opt"><h3>Your YouTube history and subscriptions</h3>
      <p class="hint">The most accurate option. Download it from <a href="https://takeout.google.com" target="_blank" rel="noopener">Google Takeout</a>: Deselect all, tick YouTube, choose JSON under “Multiple formats”, and select history and subscriptions. It’s read on this device.</p>
      <label class="btn wide file">Choose file<input id="oFile" type="file" hidden multiple accept=".zip,.json,.html,.csv,application/zip,application/json,text/html,text/csv"></label>
      <p class="hint" id="oFileName"></p></div>
    <p class="err" id="oErr"></p>
    <button class="btn primary wide" id="oNext">Start scrolling</button>`);
  $('oFile').onchange = () => { const f = [...$('oFile').files]; $('oFileName').textContent = f.map(x => x.name).join(', '); };
  $('oNext').onclick = async () => {
    const b = $('oNext'); b.disabled = true; err('');
    const ids = [...new Set([...$('oLinks').value.matchAll(/(?:shorts\/|v=|youtu\.be\/|embed\/)([\w-]{11})/g)].map(m => m[1]))];
    try {
      if (ids.length) {
        b.textContent = 'Learning from your links…';
        const vs = await details(ids.slice(0, 50), '');
        for (const v of vs) { Algo.update(S, v, { played: v.dur * 2, dur: v.dur, loops: 1, liked: true, dwell: 99 }); S.seen.push(v.id); }
        Algo.seedFromProfile(S, 0.35);
      }
      const f = $('oFile').files;
      if (f.length) await importHistory(f, t => b.textContent = t);
      save(); finish();
    } catch (e) { err(e.message); b.disabled = false; b.textContent = 'Start scrolling'; }
  };
}
