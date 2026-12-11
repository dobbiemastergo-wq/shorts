// Panels: Liked, History, Your taste, Settings. A bottom sheet on phones, a side drawer on computers.
import { S, save, quotaUsed, removeLike, replaceState, applyTuning, today } from '../core/store.js';
import Algo from '../engine/algo.js';
import { resetQueue } from '../core/feed.js';
import { importHistory } from '../core/takeout.js';
import * as subs from '../core/subs.js';
import { comments as fetchComments } from '../core/youtube.js';
import * as sync from '../core/sync.js';
import { $, esc, thumb, ago, mins, compact, toast, ICON } from './dom.js';
import { app } from './app.js';
import { pauseForPanel } from './viewer.js';

let tab = 'subs', likedShown = 60;
const drawer = $('drawer'), body = $('pbody');

export function open(t) {
  tab = t || tab;
  drawer.hidden = false;
  requestAnimationFrame(() => drawer.classList.add('show'));
  pauseForPanel(true);
  render();
  document.querySelectorAll('[data-nav]').forEach(b => b.classList.toggle('on', b.dataset.nav === tab));
}
export function close() {
  for (const id of ['steerModal', 'keysModal']) $(id).hidden = true;
  if (drawer.hidden) return;
  drawer.classList.remove('show');
  setTimeout(() => { drawer.hidden = true; }, 220);
  pauseForPanel(false);
  document.querySelectorAll('[data-nav]').forEach(b => b.classList.toggle('on', b.dataset.nav === 'feed'));
  app.refreshChrome();
}
app.open = open; app.close = close;
$('scrim').onclick = close;
$('pClose').onclick = close;
document.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { tab = b.dataset.tab; render(); body.scrollTop = 0; });

// drag the sheet's handle down to close (phones)
{
  let y0 = null;
  const head = drawer.querySelector('.phead');
  head.addEventListener('pointerdown', e => { if (e.target.closest('button')) return; y0 = e.clientY; });
  window.addEventListener('pointerup', e => { if (y0 != null && e.clientY - y0 > 70) close(); y0 = null; });
}

function render() {
  document.querySelectorAll('[data-tab]').forEach(b => { b.classList.toggle('on', b.dataset.tab === tab); b.setAttribute('aria-selected', b.dataset.tab === tab); });
  ({ subs: following, liked, history, taste, settings })[tab]();
}

/* ----- Liked ----- */
function tiles(list) {
  return `<div class="grid">${list.map(x => `<button class="tile" data-id="${esc(x.id)}">
    <img loading="lazy" alt="" src="${esc(thumb(x.id))}"><span class="tt">${esc(x.title)}</span><span class="tc">${esc(x.ch || '')}</span></button>`).join('')}</div>`;
}
function playFrom(list, fromSubs) {
  body.querySelectorAll('.tile,[data-play]').forEach(b => b.onclick = () => {
    const it = list.find(x => x.id === (b.dataset.id || b.dataset.play)); if (!it) return;
    close(); app.playItem(it, fromSubs);
  });
}

/* ----- Subscriptions ----- */
function following() {
  const list = subs.subList();
  if (!list.length) {
    body.innerHTML = empty('users', 'No subscriptions yet', 'Tap Subscribe next to a channel name to follow it. Its new Shorts show up here and in your feed.')
      + `<div class="row center"><button class="btn" id="fImp">Import my YouTube subscriptions</button><input type="file" id="fFile" hidden accept=".zip,.csv,application/zip,text/csv"></div>
      <p class="phint center" id="fMsg">From Google Takeout: the zip, or subscriptions.csv inside it.</p>`;
    bindImport(); return;
  }
  const draw = () => {
    if (tab !== 'subs') return;
    const all = subs.items(), fresh = all.filter(subs.isNew);
    body.innerHTML = `
      <div class="subhead"><span class="phint">${list.length} channel${list.length === 1 ? '' : 's'}${fresh.length ? ` · <b class="hot">${fresh.length} new</b>` : ''}</span>
        ${all.length ? `<button class="btn primary" id="fPlay">${ICON.play}${fresh.length ? 'Play new' : 'Play all'}</button>` : ''}</div>
      ${all.length ? `<div class="grid">${all.slice(0, 90).map(x => `<button class="tile" data-id="${esc(x.id)}">
        <img loading="lazy" alt="" src="${esc(thumb(x.id))}">${subs.isNew(x) ? '<span class="newtag">NEW</span>' : ''}
        <span class="tt">${esc(x.title)}</span><span class="tc">${esc(x.ch || '')} · ${ago(x.pub)}</span></button>`).join('')}</div>`
      : '<p class="phint">Checking for new Shorts…</p>'}
      <h3>Channels</h3>
      <div class="chips">${list.map(c => `<span class="chip static">${esc(c.name || 'Channel')}<button class="chipx" data-unsub="${esc(c.cid)}" aria-label="Unsubscribe from ${esc(c.name)}">${ICON.close}</button></span>`).join('')}</div>
      <div class="row"><button class="btn" id="fImp">Import from YouTube</button><input type="file" id="fFile" hidden accept=".zip,.csv,application/zip,text/csv"></div>
      <p class="phint" id="fMsg"></p>`;
    playFrom(all, true);
    if ($('fPlay')) $('fPlay').onclick = () => { const l = (fresh.length ? fresh : all).slice(0, 50); subs.markSeen(); close(); app.playList(l); };
    body.querySelectorAll('[data-unsub]').forEach(b => b.onclick = () => { const c = b.dataset.unsub; const n = (S.subs[c] || {}).name; subs.unsubscribe(c); toast('Unsubscribed from ' + n); following(); app.refreshChrome(); });
    bindImport();
  };
  draw();
  subs.refresh(25).then(n => { if (n) { draw(); app.refreshChrome(); } });
}
function bindImport() {
  $('fImp').onclick = () => $('fFile').click();
  $('fFile').onchange = async () => {
    const f = $('fFile').files[0]; if (!f) return; const m = $('fMsg');
    try { const msg = await importHistory(f, t => m.textContent = t); toast(msg); resetQueue(); following(); app.refreshChrome(); }
    catch (err) { m.textContent = err.message; }
  };
}

/* ----- Comments (video keeps playing) ----- */
const cdrawer = $('cdrawer'), cache = new Map();
let commentsFor = null;
export async function openComments(v) {
  if (!v) return;
  commentsFor = v.id;
  cdrawer.hidden = false; requestAnimationFrame(() => cdrawer.classList.add('show')); document.body.classList.add('cmt');
  $('cTitle').textContent = v.comments != null ? `${compact(v.comments)} comments` : 'Comments';
  const cb = $('cbody');
  if (!cache.has(v.id)) {
    cb.innerHTML = '<p class="phint">Loading comments…</p>';
    try { cache.set(v.id, await fetchComments(v.id)); } catch (e) { cb.innerHTML = `<p class="phint">Couldn’t load comments: ${esc(e.message)}</p>`; return; }
  }
  if (commentsFor !== v.id) return;
  const list = cache.get(v.id);
  cb.innerHTML = list === null ? empty('comment', 'Comments are off', 'The creator turned off comments for this Short.')
    : !list.length ? empty('comment', 'No comments yet', 'Be the first on YouTube.')
    : `<ul class="comments">${list.map(c => `<li><img alt="" loading="lazy" referrerpolicy="no-referrer" src="${esc(c.img)}" onerror="this.style.visibility='hidden'">
        <div><small><b>${esc(c.a)}</b> · ${ago(c.at)}</small><p>${esc(c.t)}</p>
        <small class="cl">${ICON.heart}${c.l ? compact(c.l) : ''}${c.r ? ` · ${c.r} repl${c.r === 1 ? 'y' : 'ies'}` : ''}</small></div></li>`).join('')}</ul>
      <a class="btn wide" href="https://www.youtube.com/shorts/${esc(v.id)}" target="_blank" rel="noopener">Reply or see all on YouTube</a>`;
}
export function closeComments() {
  if (cdrawer.hidden) return;
  cdrawer.classList.remove('show'); commentsFor = null; document.body.classList.remove('cmt');
  setTimeout(() => { if (!cdrawer.classList.contains('show')) cdrawer.hidden = true; }, 220);
}
app.comments = v => (cdrawer.hidden ? openComments(v) : closeComments());
app.closeComments = closeComments;
app.openComments = openComments;
cdrawer.querySelectorAll('[data-cclose]').forEach(b => b.onclick = closeComments);
function liked() {
  const L = S.likes;
  if (!L.length) { body.innerHTML = empty('heart', 'No likes yet', 'Double-tap a Short or tap the heart. Your likes collect here so you can watch them again.'); return; }
  body.innerHTML = `<div class="phint">${L.length} liked Short${L.length === 1 ? '' : 's'}. Tap one to watch it again.</div>${tiles(L.slice(0, likedShown))}
    ${L.length > likedShown ? '<button class="btn wide" id="more">Show more</button>' : ''}`;
  playFrom(L);
  if ($('more')) $('more').onclick = () => { likedShown += 60; liked(); };
}

/* ----- History ----- */
function history() {
  const H = S.watched;
  if (!H.length) { body.innerHTML = empty('clock', 'Nothing watched yet', 'Shorts you watch show up here, newest first.'); return; }
  body.innerHTML = `<div class="phint">Your last ${H.length} Shorts. <button class="link" id="clearH">Clear history</button></div>
    <ul class="rows">${H.slice(0, 150).map(x => `<li><button data-play="${esc(x.id)}">
      <img loading="lazy" alt="" src="${esc(thumb(x.id))}"><span><b>${esc(x.title)}</b><small>${esc(x.ch || '')} · ${ago(x.at)} · watched ${x.pct}%</small></span></button></li>`).join('')}</ul>`;
  playFrom(H);
  $('clearH').onclick = e => {
    if (!e.target.dataset.sure) { e.target.dataset.sure = 1; e.target.textContent = 'Tap again to clear'; return; }
    S.watched = []; save(); history(); toast('History cleared');
  };
}

/* ----- Your taste ----- */
function taste() {
  const st = S.stats, isToday = st.day === today();
  const topics = Object.entries(S.w).filter(([, v]) => v > 0.2).sort((a, b) => b[1] - a[1]).slice(0, 15);
  const max = topics.length ? topics[0][1] : 1;
  const names = {}; for (const x of [...S.watched, ...S.likes]) if (x.cid) names[x.cid] = x.ch;
  const chans = Object.entries(S.ch).filter(([c, v]) => v > 0.3 && names[c] && !S.blocked[c]).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const blocked = Object.keys(S.blocked);
  const adv = S.set.adv ?? 0.5;
  body.innerHTML = `
  <div class="stats">
    <div><b>${isToday ? st.count : 0}</b><span>Shorts today</span></div>
    <div><b>${mins(isToday ? st.secs : 0)}</b><span>watched today</span></div>
    <div><b>${compact(st.total)}</b><span>Shorts all time</span></div>
    <div><b>${compact(S.likes.length)}</b><span>liked</span></div>
  </div>
  <h3>What you’re into</h3>
  ${topics.length ? `<p class="phint">Learned from how you watch. Tap ✕ to stop seeing a topic.</p>
  <ul class="bars">${topics.map(([k, v]) => `<li><span class="lbl">${esc(k)}</span><span class="track"><i style="width:${Math.max(6, 100 * v / max)}%"></i></span><button class="x" data-drop="${esc(k)}" aria-label="Stop showing ${esc(k)}">${ICON.close}</button></li>`).join('')}</ul>`
    : '<p class="phint">Nothing learned yet. Keep scrolling and this fills in.</p>'}
  ${chans.length ? `<h3>Channels you come back to</h3><div class="chips">${chans.map(([c]) => `<span class="chip static">${esc(names[c])}</span>`).join('')}</div>` : ''}
  <h3>Explore or stay focused</h3>
  <p class="phint">How often the feed tries something new.</p>
  <div class="slider"><span>Focused</span><input type="range" id="adv" min="0" max="1" step="0.05" value="${adv}" aria-label="Exploration"><span>Adventurous</span></div>
  <h3>Add interests</h3>
  <form class="inline" id="addT"><input type="text" id="addTIn" placeholder="e.g. skateboarding" aria-label="New interest"><button class="btn">Add</button></form>
  ${blocked.length ? `<h3>Hidden channels</h3><p class="phint">${blocked.length} channel${blocked.length === 1 ? '' : 's'} you marked “not for me”. <button class="link" id="unblock">Show them again</button></p>` : ''}`;
  body.querySelectorAll('[data-drop]').forEach(b => b.onclick = () => { Algo.dropTopic(S, b.dataset.drop); save(); resetQueue(); b.closest('li').remove(); toast('You won’t see much ' + b.dataset.drop + ' now'); });
  $('adv').oninput = e => { S.set.adv = +e.target.value; applyTuning(); save(); };
  $('addT').onsubmit = e => {
    e.preventDefault(); const t = $('addTIn').value.trim().toLowerCase(); if (!t) return;
    S.w[t] = Math.max(S.w[t] || 0, 3); if (!S.seeds.includes(t)) S.seeds.push(t); Algo.seedFromProfile(S, 0.35); save(); resetQueue();
    toast('Added ' + t); taste();
  };
  if ($('unblock')) $('unblock').onclick = () => { for (const c of Object.keys(S.blocked)) { delete S.blocked[c]; S.m.e['c:' + c] = 0; S.m.s['c:' + c] = 0; S.ch[c] = 0; } save(); taste(); toast('Hidden channels can show up again'); };
}

/* ----- Settings ----- */
const sw = (id, on, label, hint) => `<label class="toggle"><span><b>${label}</b>${hint ? `<small>${hint}</small>` : ''}</span><input type="checkbox" id="${id}" ${on ? 'checked' : ''}><i></i></label>`;
function settings() {
  const used = quotaUsed(), Y = sync.Y;
  const maskKey = S.key ? S.key.slice(0, 6) + '…' + S.key.slice(-4) : 'not set';
  body.innerHTML = `
  <h3>Playback</h3>
  ${sw('sAuto', S.set.autoNext, 'Play the next Short automatically', 'Off: Shorts loop until you swipe, like on YouTube.')}
  ${sw('sSound', S.sound, 'Start with sound on')}
  ${sw('sWhy', S.set.why, 'Show why each Short was picked')}
  ${sw('sClean', S.set.clean, 'Hide YouTube’s labels on the video', 'Crops YouTube’s own title and buttons off the video edges. Turn off if videos look cut off.')}
  <label class="field"><span>Break reminder</span><select id="sBreak">
    <option value="0">Off</option><option value="15">After 15 minutes</option><option value="30">After 30 minutes</option><option value="60">After 1 hour</option></select></label>
  <h3>Feed</h3>
  <label class="field"><span>Safe search</span><select id="sSafe">
    <option value="none">Off</option><option value="moderate">Moderate</option><option value="strict">Strict</option></select></label>
  <label class="field"><span>Language of results</span><select id="sLang">
    <option value="auto">Same as this device</option><option value="any">Any language</option>
    <option value="en">English</option><option value="nl">Dutch</option><option value="de">German</option><option value="fr">French</option><option value="es">Spanish</option></select></label>
  <div class="row"><button class="btn" id="sTopics">Change interests</button></div>

  <h3>Sync between devices</h3>
  ${Y.token ? `<p class="phint">Connected. Last synced ${ago(Y.ok)}.${Y.err ? ' Problem: ' + esc(Y.err) : ''}</p>
    <div class="row"><button class="btn" id="sSyncNow">Sync now</button><button class="btn danger" id="sUnsync">Disconnect</button></div>`
  : `<p class="phint">Keeps your algorithm, likes and settings the same on your phone and computer, through one secret Gist in your GitHub account. <a href="${sync.TOKEN_URL}" target="_blank" rel="noopener">Make a token</a> (the gist box is already ticked; choose No expiration), then paste it here and on your other device.</p>
    <form class="inline" id="sSync"><input type="text" id="sTok" autocomplete="off" spellcheck="false" placeholder="ghp_…" aria-label="GitHub token"><button class="btn">Connect</button></form>`}
  <p class="phint" id="sSyncMsg"></p>

  <h3>Teach it faster</h3>
  <p class="phint">Import your YouTube watch history and subscriptions from Google Takeout (the .zip, or a file inside it). It’s read on this device.</p>
  <div class="row"><button class="btn" id="sHist">Import watch history</button><input type="file" id="sFile" hidden accept=".zip,.json,.html,.csv,application/zip,application/json,text/html,text/csv"></div>
  <p class="phint" id="sHistMsg"></p>

  <h3>YouTube API</h3>
  <p class="phint">Key ${esc(maskKey)} · ${used.toLocaleString()} of 10,000 units used today</p>
  <div class="meter"><i style="width:${Math.min(100, used / 100)}%"></i></div>
  <div class="row"><button class="btn" id="sKey">Change API key</button></div>

  <h3>Backup</h3>
  <div class="row"><button class="btn" id="sCopy">Copy backup</button><button class="btn" id="sPaste">Restore from backup</button></div>
  <textarea id="sTxt" hidden placeholder="Paste a backup here, then tap Restore again"></textarea>

  <h3>Help</h3>
  <div class="row"><button class="btn" id="sKeys">Keyboard shortcuts</button></div>
  <p class="phint">Swipe or scroll for the next Short. Tap to pause, double-tap to like, hold for 2× speed. Tap the channel name for more from them.</p>

  <h3>Start over</h3>
  <div class="row"><button class="btn danger" id="sReset">Forget everything it learned</button></div>`;
  $('sSafe').value = S.set.safe; $('sLang').value = S.set.lang; $('sBreak').value = String(S.set.breakMin || 0);
  $('sClean').onchange = e => { S.set.clean = e.target.checked; save(); document.body.classList.toggle('clean', S.set.clean); };
  $('sBreak').onchange = e => { S.set.breakMin = +e.target.value; save(); };
  const set = (k, v) => { S.set[k] = v; save(); };
  $('sAuto').onchange = e => set('autoNext', e.target.checked);
  $('sSound').onchange = e => { S.sound = e.target.checked; save(); };
  $('sWhy').onchange = e => set('why', e.target.checked);
  $('sSafe').onchange = e => { set('safe', e.target.value); S.tok = {}; resetQueue(); };
  $('sLang').onchange = e => { set('lang', e.target.value); S.tok = {}; resetQueue(); };
  $('sTopics').onclick = () => { close(); app.setup('topics'); };
  $('sKey').onclick = () => { close(); app.setup('key'); };
  $('sKeys').onclick = () => { $('keysModal').hidden = false; };
  const sm = t => $('sSyncMsg').textContent = t;
  if ($('sSync')) $('sSync').onsubmit = async e => {
    e.preventDefault(); const t = $('sTok').value;
    if (!sync.looksLikeToken(t)) { sm('That doesn’t look like a GitHub token. It starts with ghp_.'); return; }
    sm('Connecting…'); try { await sync.connect(t); settings(); toast('Sync is on'); } catch (err) { sm(err.message); }
  };
  if ($('sSyncNow')) $('sSyncNow').onclick = async () => { sm('Syncing…'); try { await sync.sync(); settings(); } catch (err) { sm(err.message); } };
  if ($('sUnsync')) $('sUnsync').onclick = () => { sync.disconnect(); settings(); };
  $('sHist').onclick = () => $('sFile').click();
  $('sFile').onchange = async () => {
    const f = $('sFile').files[0]; if (!f) return; const m = $('sHistMsg');
    try { m.textContent = (await importHistory(f, t => m.textContent = t)) + ' Your feed is updated.'; resetQueue(); app.refreshChrome(); }
    catch (err) { m.textContent = err.message; }
  };
  $('sCopy').onclick = async () => {
    const { key, ...rest } = S; const txt = JSON.stringify(rest);
    try { await navigator.clipboard.writeText(txt); toast('Backup copied. Paste it somewhere safe'); }
    catch (e) { const t = $('sTxt'); t.hidden = false; t.value = txt; t.select(); }
  };
  $('sPaste').onclick = () => {
    const t = $('sTxt'); if (t.hidden || !t.value.trim()) { t.hidden = false; t.value = ''; t.focus(); return; }
    try { const o = JSON.parse(t.value); replaceState({ ...o, key: S.key }); save(); resetQueue(); toast('Restored'); settings(); }
    catch (e) { toast('That isn’t a valid backup'); }
  };
  $('sReset').onclick = e => {
    if (!e.target.dataset.sure) { e.target.dataset.sure = 1; e.target.textContent = 'Tap again to forget everything'; return; }
    replaceState({ key: S.key, set: S.set, sound: S.sound }); save(); location.reload();
  };
}

function empty(icon, title, text) { return `<div class="empty">${ICON[icon]}<b>${title}</b><p>${text}</p></div>`; }

// keep the sidebar nav and the drawer in step
document.querySelectorAll('[data-nav]').forEach(b => b.onclick = () => b.dataset.nav === 'feed' ? close() : open(b.dataset.nav));
// modals
document.querySelectorAll('.modal [data-close]').forEach(b => b.onclick = () => { b.closest('.modal').hidden = true; });
