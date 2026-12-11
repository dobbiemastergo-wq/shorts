// Panels: Liked, History, Your taste, Settings. A bottom sheet on phones, a side drawer on computers.
import { S, save, quotaUsed, removeLike, toggleSaved, replaceState, applyTuning, today, dayKey, resetInterests } from '../core/store.js';
import Algo from '../engine/algo.js';
import { resetQueue } from '../core/feed.js';
import { importHistory } from '../core/takeout.js';
import * as subs from '../core/subs.js';
import { comments as fetchComments, searchShorts } from '../core/youtube.js';
import * as sync from '../core/sync.js';
import { importAccount, forgetAccount, looksLikeClientId } from '../core/account.js';
import { $, esc, thumb, ago, mins, compact, toast, ICON } from './dom.js';
import { app } from './app.js';
import { pauseForPanel } from './viewer.js';
import { installState, install } from './install.js';

let tab = 'subs', likedShown = 60;
const drawer = $('drawer'), body = $('pbody');

let lib = 'liked';       // Liked tab shows 'liked' or 'saved'
let histQ = '';          // History filter
export function open(t, sub) {
  tab = t || tab; if (sub) lib = sub;
  drawer.hidden = false;
  requestAnimationFrame(() => drawer.classList.add('show'));
  pauseForPanel(true);
  render();
  document.querySelectorAll('[data-nav]').forEach(b => b.classList.toggle('on', b.dataset.nav === tab));
}
export function close() {
  for (const id of ['steerModal', 'keysModal', 'moreModal']) $(id).hidden = true;
  app.closeChannel && app.closeChannel();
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
  ({ search, subs: following, liked, history, taste, settings })[tab]();
  // keep the chosen tab visible when the tab row scrolls sideways
  const on = document.querySelector('.tabs .on'); if (on) requestAnimationFrame(() => on.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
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

/* ----- Search ----- */
let sq = '', sres = null, snext = '', sbusy = false;
export function openSearch(q) { open('search'); if (q) runSearch(q); else setTimeout(() => $('sIn') && $('sIn').focus(), 260); }
app.openSearch = openSearch;
async function runSearch(q) {
  q = q.trim(); if (!q || sbusy) return;
  sq = q; sres = null; snext = ''; sbusy = true; search();
  try { const r = await searchShorts(q); sres = r.items; snext = r.next; }
  catch (e) { sres = []; toast(/quota/i.test(e.message) ? 'Today’s YouTube quota is used up' : 'Search failed: ' + e.message); }
  // searching for something is a signal you're into it
  for (const t of Algo.terms({ title: q, tags: [] })) S.w[t] = Math.min(6, (S.w[t] || 0) + 0.5);
  save(); sbusy = false; search();
}
function search() {
  if (tab !== 'search') return;
  const recent = (S.searches || []).slice(0, 8);
  body.innerHTML = `
    <form class="inline" id="sForm"><input id="sIn" type="search" placeholder="Search Shorts" value="${esc(sq)}" enterkeyhint="search" aria-label="Search Shorts"><button class="btn primary">Search</button></form>
    ${!sq && recent.length ? `<h3>Recent searches</h3><div class="chips">${recent.map(r => `<button class="chip" data-q="${esc(r)}">${esc(r)}</button>`).join('')}</div>` : ''}
    ${!sq ? '<p class="phint" style="margin-top:14px">Each search uses about 1% of your daily YouTube quota. To just lean your feed toward a topic, use Steer instead.</p>' : ''}
    ${sq && sbusy ? '<p class="phint" style="margin-top:14px">Searching…</p>' : ''}
    ${sq && sres ? (sres.length ? `<div class="subhead" style="margin-top:14px"><span class="phint">${sres.length} Shorts for “${esc(sq)}”</span>
        <button class="btn" id="sSteer">${ICON.steer}Steer feed</button></div>${tiles(sres)}
        ${snext ? '<button class="btn wide" id="sMore" style="margin-top:12px">More results</button>' : ''}` : empty('search', 'No Shorts found', 'Try different words.')) : ''}`;
  $('sForm').onsubmit = e => { e.preventDefault(); const q = $('sIn').value.trim(); if (!q) return;
    S.searches = [q, ...(S.searches || []).filter(x => x.toLowerCase() !== q.toLowerCase())].slice(0, 12); runSearch(q); };
  body.querySelectorAll('[data-q]').forEach(b => b.onclick = () => runSearch(b.dataset.q));
  if (sres) body.querySelectorAll('.tile').forEach(b => b.onclick = () => { const i = sres.findIndex(x => x.id === b.dataset.id); close(); app.playList(sres.slice(i), 'search'); });
  if ($('sSteer')) $('sSteer').onclick = () => { close(); app.steerTo(sq); };
  if ($('sMore')) $('sMore').onclick = async () => {
    const btn = $('sMore'); btn.disabled = true; btn.textContent = 'Loading…';
    try { const r = await searchShorts(sq, snext); const have = new Set(sres.map(x => x.id)); sres.push(...r.items.filter(x => !have.has(x.id))); snext = r.next; }
    catch (e) { toast('Couldn’t load more: ' + e.message); }
    search();
  };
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
const cdrawer = $('cdrawer'), cache = new Map();   // key: id + order -> { items, next } | null
let commentsFor = null, cOrder = 'relevance';
const cRow = c => `<li><img alt="" loading="lazy" referrerpolicy="no-referrer" src="${esc(c.img)}" onerror="this.style.visibility='hidden'">
  <div><small><b>${esc(c.a)}</b> · ${ago(c.at)}</small><p>${esc(c.t)}</p>
  <small class="cl">${ICON.heart}${c.l ? compact(c.l) : ''}${c.r ? ` · ${c.r} repl${c.r === 1 ? 'y' : 'ies'}` : ''}</small></div></li>`;
export async function openComments(v) {
  if (!v) return;
  v.engaged = true;                              // reading the comments is a sign of interest
  app.closeChannel && app.closeChannel();
  commentsFor = v.id;
  cdrawer.hidden = false; requestAnimationFrame(() => cdrawer.classList.add('show')); document.body.classList.add('cmt');
  $('cTitle').textContent = v.comments != null ? `${compact(v.comments)} comments` : 'Comments';
  const cb = $('cbody'), key = v.id + cOrder;
  const sortBar = `<div class="seg small" id="cSort"><button data-o="relevance" class="${cOrder === 'relevance' ? 'on' : ''}">Top</button><button data-o="time" class="${cOrder === 'time' ? 'on' : ''}">Newest</button></div>`;
  if (!cache.has(key)) {
    cb.innerHTML = sortBar + '<p class="phint">Loading comments…</p>';
    try { cache.set(key, await fetchComments(v.id, cOrder)); } catch (e) { cb.innerHTML = `<p class="phint">Couldn’t load comments: ${esc(e.message)}</p>`; return; }
  }
  if (commentsFor !== v.id) return;
  const page = cache.get(key);
  cb.innerHTML = page === null ? empty('comment', 'Comments are off', 'The creator turned off comments for this Short.')
    : !page.items.length ? sortBar + empty('comment', 'No comments yet', 'Be the first on YouTube.')
    : `${sortBar}<ul class="comments" id="cList">${page.items.map(cRow).join('')}</ul>
      ${page.next ? '<button class="btn wide" id="cMore">Load more comments</button>' : ''}
      <a class="btn wide" href="https://www.youtube.com/shorts/${esc(v.id)}" target="_blank" rel="noopener">Reply on YouTube</a>`;
  cb.querySelectorAll('#cSort [data-o]').forEach(b => b.onclick = () => { if (cOrder !== b.dataset.o) { cOrder = b.dataset.o; openComments(v); } });
  if ($('cMore')) $('cMore').onclick = async () => {
    const btn = $('cMore'); btn.disabled = true; btn.textContent = 'Loading…';
    try {
      const more = await fetchComments(v.id, cOrder, page.next);
      page.items.push(...more.items); page.next = more.next;
      $('cList').insertAdjacentHTML('beforeend', more.items.map(cRow).join(''));
      if (page.next) { btn.disabled = false; btn.textContent = 'Load more comments'; } else btn.remove();
    } catch (e) { btn.textContent = 'Couldn’t load more'; }
  };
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
  const saved = lib === 'saved', L = saved ? (S.saved || []) : S.likes;
  const seg = `<div class="seg small libseg" id="libSeg"><button data-lib="liked" class="${saved ? '' : 'on'}">Liked · ${S.likes.length}</button><button data-lib="saved" class="${saved ? 'on' : ''}">Saved · ${(S.saved || []).length}</button></div>`;
  if (!L.length) body.innerHTML = seg + (saved ? empty('bookmark', 'Nothing saved yet', 'Tap ••• on a Short and choose Save for later (or press V). Saved Shorts wait here.')
    : empty('heart', 'No likes yet', 'Double-tap a Short or tap the heart. Your likes collect here so you can watch them again.'));
  else {
    body.innerHTML = `${seg}<div class="subhead"><p class="phint">${saved ? 'Saved for later. Tap one to watch it.' : 'Tap one to watch it again.'}</p>
      <button class="btn" id="libPlay">${ICON.play}Play all</button></div>${tiles(L.slice(0, likedShown))}
      ${L.length > likedShown ? '<button class="btn wide" id="more">Show more</button>' : ''}`;
    playFrom(L);
    $('libPlay').onclick = () => { close(); app.playList(L.slice(0, 100), null); };
    if ($('more')) $('more').onclick = () => { likedShown += 60; liked(); };
    if (saved) body.querySelectorAll('.tile').forEach(t => {
      const x = document.createElement('span'); x.className = 'tilex'; x.innerHTML = ICON.close; x.title = 'Remove from saved';
      x.onclick = e => { e.stopPropagation(); const v = S.saved.find(s => s.id === t.dataset.id); if (v) toggleSaved(v); liked(); };
      t.appendChild(x);
    });
  }
  body.querySelectorAll('[data-lib]').forEach(b => b.onclick = () => { lib = b.dataset.lib; likedShown = 60; liked(); });
}

/* ----- History ----- */
function history() {
  const all = S.watched;
  if (!all.length) { body.innerHTML = empty('clock', 'Nothing watched yet', 'Shorts you watch show up here, newest first.'); return; }
  const q = histQ.trim().toLowerCase();
  const H = q ? all.filter(x => ((x.title || '') + ' ' + (x.ch || '')).toLowerCase().includes(q)) : all;
  body.innerHTML = `<input type="search" id="hQ" class="hq" placeholder="Search your history" aria-label="Search your history" value="${esc(histQ)}">
    <div class="phint">${q ? `${H.length} of ${all.length} Shorts match` : `Your last ${all.length} Shorts.`} <button class="link" id="clearH">Clear history</button></div>
    <ul class="rows">${H.slice(0, 150).map(x => `<li><button data-play="${esc(x.id)}">
      <img loading="lazy" alt="" src="${esc(thumb(x.id))}"><span><b>${esc(x.title)}</b><small>${esc(x.ch || '')} · ${ago(x.at)} · watched ${x.pct}%</small></span></button></li>`).join('')}</ul>`;
  playFrom(H);
  $('hQ').oninput = e => { histQ = e.target.value; history(); const i = $('hQ'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); };
  $('clearH').onclick = e => {
    if (!e.target.dataset.sure) { e.target.dataset.sure = 1; e.target.textContent = 'Tap again to clear'; return; }
    S.watched = []; save(); history(); toast('History cleared');
  };
}

/* ----- Your week: minutes watched per day, one column per day ----- */
function weekChart() {
  const days = S.stats.days || {}, out = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - i);
    out.push({ d, secs: days[dayKey(d)] || 0, today: i === 0 });
  }
  const total = out.reduce((a, x) => a + x.secs, 0);
  if (!total) return '';
  const peak = Math.max(...out.map(x => x.secs));
  const top = Math.max(60, Math.ceil(peak / 60 / 5) * 5 * 60); // round the scale up to 5 minutes
  const fmt = s => s < 60 ? (s ? '<1 min' : '0 min') : mins(s);
  const peakI = out.findIndex(x => x.secs === peak);
  return `<h3>Your week</h3>
  <div class="week">
    <div class="wk-hero"><b>${mins(total)}</b><span>in the last 7 days · ${mins(total / 7)} a day on average</span></div>
    <div class="wk-plot" role="list" aria-label="Minutes watched per day">
      <span class="wk-grid" style="--p:.5"></span><span class="wk-tick" style="--p:.5">${Math.round(top / 120)}m</span>
      <span class="wk-tick" style="--p:1">${Math.round(top / 60)}m</span>
      ${out.map((x, i) => {
        const lab = x.d.toLocaleDateString(undefined, { weekday: 'short' }), full = x.d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' });
        const h = x.secs ? Math.max(2, 100 * x.secs / top) : 0;
        return `<button class="wk-col${x.today ? ' today' : ''}" role="listitem" data-tip="${esc(full)} · ${fmt(x.secs)}" aria-label="${esc(full)}: ${fmt(x.secs)}">
          <span class="wk-bar" style="height:${h}%">${i === peakI ? `<em>${fmt(x.secs)}</em>` : ''}</span><small>${esc(x.today ? 'Today' : lab)}</small></button>`;
      }).join('')}
      <div class="wk-tip" hidden></div>
    </div>
  </div>`;
}
function wireWeek() {
  const plot = body.querySelector('.wk-plot'); if (!plot) return;
  const tip = plot.querySelector('.wk-tip');
  const show = b => {
    tip.textContent = b.dataset.tip; tip.hidden = false; plot.classList.add('tipping');
    const bar = b.querySelector('.wk-bar'), pr = plot.getBoundingClientRect(), r = b.getBoundingClientRect();
    tip.style.left = Math.min(pr.width - tip.offsetWidth / 2 - 2, Math.max(tip.offsetWidth / 2 + 2, r.left - pr.left + r.width / 2)) + 'px';
    tip.style.bottom = `calc(${bar.style.height || '0%'} + 30px)`;
  };
  plot.querySelectorAll('.wk-col').forEach(b => {
    b.onpointerenter = () => show(b); b.onfocus = () => show(b); b.onclick = () => show(b);
  });
  const hide = () => { tip.hidden = true; plot.classList.remove('tipping'); };
  plot.onpointerleave = hide; plot.addEventListener('focusout', hide);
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
  ${weekChart()}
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
  <h3>Wrong idea about you?</h3>
  <p class="phint">Start the interests over. Your likes, saved Shorts, history and subscriptions stay; it restarts from what you liked and learns again as you swipe.</p>
  <div class="row"><button class="btn danger" id="resetW">Reset interests</button></div>
  ${blocked.length ? `<h3>Hidden channels</h3><p class="phint">${blocked.length} channel${blocked.length === 1 ? '' : 's'} you marked “not for me”. <button class="link" id="unblock">Show them again</button></p>` : ''}`;
  wireWeek();
  body.querySelectorAll('[data-drop]').forEach(b => b.onclick = () => { Algo.dropTopic(S, b.dataset.drop); save(); resetQueue(); b.closest('li').remove(); toast('You won’t see much ' + b.dataset.drop + ' now'); });
  $('adv').oninput = e => { S.set.adv = +e.target.value; applyTuning(); save(); };
  $('addT').onsubmit = e => {
    e.preventDefault(); const t = $('addTIn').value.trim().toLowerCase(); if (!t) return;
    S.w[t] = Math.max(S.w[t] || 0, 3); if (!S.seeds.includes(t)) S.seeds.push(t); Algo.seedFromProfile(S, 0.35); save(); resetQueue();
    toast('Added ' + t); taste();
  };
  $('resetW').onclick = e => {
    if (!e.target.dataset.sure) { e.target.dataset.sure = 1; e.target.textContent = 'Tap again to reset interests'; return; }
    resetInterests(); resetQueue(); taste();
    toast('Interests reset. Swipe a bit and it learns again', { label: 'Import history', run: () => { tab = 'settings'; render(); setTimeout(() => $('sHist') && $('sHist').scrollIntoView({ block: 'center' }), 50); } });
  };
  if ($('unblock')) $('unblock').onclick = () => { for (const c of Object.keys(S.blocked)) { delete S.blocked[c]; S.m.e['c:' + c] = 0; S.m.s['c:' + c] = 0; S.ch[c] = 0; } save(); taste(); toast('Hidden channels can show up again'); };
}

/* ----- Settings ----- */
const sw = (id, on, label, hint) => `<label class="toggle"><span><b>${label}</b>${hint ? `<small>${hint}</small>` : ''}</span><input type="checkbox" id="${id}" ${on ? 'checked' : ''}><i></i></label>`;
function settings() {
  const used = quotaUsed(), Y = sync.Y;
  const maskKey = S.key ? S.key.slice(0, 6) + '…' + S.key.slice(-4) : 'not set';
  const inst = installState();
  body.innerHTML = `
  ${inst === 'installed' ? '' : `<h3>App</h3>
  ${inst === 'prompt' ? `<p class="phint">Put Drift on your home screen or desktop. It opens full screen, like an app.</p><div class="row"><button class="btn primary" id="sInstall">${ICON.download}Install app</button></div>`
    : inst === 'ios' ? '<p class="phint">To put Drift on your home screen: tap the Share button in Safari, then <b>Add to Home Screen</b>. It opens full screen, like an app.</p>'
    : '<p class="phint">To install Drift as an app, use your browser’s menu: <b>Install app</b> or <b>Add to Home screen</b>.</p>'}`}
  <h3>Playback</h3>
  ${sw('sAuto', S.set.autoNext, 'Play the next Short automatically', 'Off: Shorts loop until you swipe, like on YouTube.')}
  ${sw('sSound', S.sound, 'Start with sound on')}
  ${sw('sWhy', S.set.why, 'Show why each Short was picked')}
  ${sw('sSaver', S.set.saver, 'Data saver', 'Lower quality and no loading ahead. Uses much less mobile data; the next Short starts a bit slower.')}
  ${sw('sClean', S.set.clean, 'Hide YouTube’s labels on the video', 'Crops YouTube’s own title and buttons off the video edges. Turn off if videos look cut off.')}
  <label class="field"><span>Break reminder</span><select id="sBreak">
    <option value="0">Off</option><option value="15">After 15 minutes</option><option value="30">After 30 minutes</option><option value="60">After 1 hour</option></select></label>
  <h3>Feed</h3>
  <label class="field"><span>Safe search</span><select id="sSafe">
    <option value="none">Off</option><option value="moderate">Moderate</option><option value="strict">Strict</option></select></label>
  <label class="field"><span>Language of results</span><select id="sLang">
    <option value="auto">Same as this device</option><option value="any">Any language</option>
    <option value="en">English</option><option value="nl">Dutch</option><option value="de">German</option><option value="fr">French</option><option value="es">Spanish</option></select></label>
  ${sw('sLangOnly', S.set.langOnly !== false, 'Only Shorts in that language', 'Hides Shorts whose audio or title is in another language.')}
  <div class="row"><button class="btn" id="sTopics">Change interests</button></div>

  <h3>Sync between devices</h3>
  ${Y.token ? `<p class="phint">Connected. Last synced ${ago(Y.ok)}.${Y.err ? ' Problem: ' + esc(Y.err) : ''}</p>
    <div class="row"><button class="btn" id="sSyncNow">Sync now</button><button class="btn danger" id="sUnsync">Disconnect</button></div>`
  : `<p class="phint">Keeps your algorithm, likes and settings the same on your phone and computer, through one secret Gist in your GitHub account. <a href="${sync.TOKEN_URL}" target="_blank" rel="noopener">Make a token</a> (the gist box is already ticked; choose No expiration), then paste it here and on your other device.</p>
    <form class="inline" id="sSync"><input type="text" id="sTok" autocomplete="off" spellcheck="false" placeholder="ghp_…" aria-label="GitHub token"><button class="btn">Connect</button></form>`}
  <p class="phint" id="sSyncMsg"></p>

  <h3>Your YouTube account</h3>
  ${S.yt ? `<p class="phint">Learned from ${S.yt.subs} subscriptions (recent ones count most), ${S.yt.likes} liked videos${S.yt.dislikes ? ` and ${S.yt.dislikes} dislikes` : ''}, ${ago(S.yt.at)}. Drift finds new creators starting from these, so it barely needs search.</p>`
    : `<p class="phint">Sign in with Google so Drift starts from your real subscriptions and liked videos (read-only; Drift can’t change anything in your account).</p>`}
  ${looksLikeClientId(S.set.oauthId) ? `<div class="row"><button class="btn" id="sAcc">${S.yt ? 'Update from YouTube' : 'Sign in with Google'}</button><button class="btn" id="sAccId">Change client ID</button>${S.yt ? '<button class="btn danger" id="sAccOff">Forget</button>' : ''}</div>` : ''}
  <details class="how" id="sAccHow" ${looksLikeClientId(S.set.oauthId) ? '' : 'open'}><summary>One-time setup (about 5 minutes)</summary>
    <ol class="steps">
      <li>Open <a href="https://console.cloud.google.com/auth/overview" target="_blank" rel="noopener">Google Cloud → Google Auth Platform</a> in the <b>same project as your API key</b>, and click <b>Get started</b>. App name: Drift. Pick your email, Audience: <b>External</b>, then finish.</li>
      <li>Go to <b>Audience → Test users → Add users</b> and add your own Google account.</li>
      <li>Go to <b>Clients → Create client</b>. Application type: <b>Web application</b>.</li>
      <li>Under <b>Authorized JavaScript origins</b> add <code>${esc(location.origin)}</code> exactly, then <b>Create</b>.</li>
      <li>Copy the <b>Client ID</b> (ends in .apps.googleusercontent.com) and paste it below.</li>
      <li>When you sign in, Google says it “hasn’t verified this app”: that’s normal for your own app. Tap <b>Continue</b>.</li>
    </ol>
    <form class="inline" id="sAccForm"><input type="text" id="sAccIn" autocomplete="off" spellcheck="false" placeholder="1234…apps.googleusercontent.com" aria-label="OAuth client ID" value="${esc(S.set.oauthId || '')}"><button class="btn">Save</button></form>
  </details>
  <p class="phint" id="sAccMsg"></p>

  <h3>Teach it faster</h3>
  <p class="phint">Import your YouTube watch history, search history and subscriptions from Google Takeout. Pick the .zip (if Takeout gave you several, select them all) or the files inside it. It’s read on this device.</p>
  <div class="row"><button class="btn" id="sHist">Import watch history</button><input type="file" id="sFile" hidden multiple accept=".zip,.json,.html,.csv,application/zip,application/json,text/html,text/csv"></div>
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
  if ($('sInstall')) $('sInstall').onclick = async () => { if (await install()) toast('Installed'); settings(); };
  $('sSafe').value = S.set.safe; $('sLang').value = S.set.lang; $('sBreak').value = String(S.set.breakMin || 0);
  $('sClean').onchange = e => { S.set.clean = e.target.checked; save(); document.body.classList.toggle('clean', S.set.clean); };
  $('sSaver').onchange = e => { S.set.saver = e.target.checked; save(); };
  $('sBreak').onchange = e => { S.set.breakMin = +e.target.value; save(); };
  const set = (k, v) => { S.set[k] = v; save(); };
  $('sAuto').onchange = e => set('autoNext', e.target.checked);
  $('sSound').onchange = e => { S.sound = e.target.checked; save(); };
  $('sWhy').onchange = e => set('why', e.target.checked);
  $('sSafe').onchange = e => { set('safe', e.target.value); S.tok = {}; resetQueue(); };
  $('sLang').onchange = e => { set('lang', e.target.value); S.tok = {}; resetQueue(); };
  $('sLangOnly').onchange = e => { set('langOnly', e.target.checked); resetQueue(); };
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
  const am = t => $('sAccMsg').textContent = t;
  $('sAccForm').onsubmit = e => {
    e.preventDefault(); const v = $('sAccIn').value.trim();
    if (!looksLikeClientId(v)) { am('That doesn’t look like a client ID. It looks like 1234567890-abc123….apps.googleusercontent.com'); return; }
    S.set.oauthId = v; save(); settings(); setTimeout(() => $('sAcc') && $('sAcc').focus(), 30);
  };
  if ($('sAccId')) $('sAccId').onclick = () => { $('sAccHow').open = true; $('sAccIn').focus(); };
  if ($('sAccOff')) $('sAccOff').onclick = () => { forgetAccount(); settings(); toast('Forgot your YouTube account data'); };
  if ($('sAcc')) $('sAcc').onclick = async () => {
    const b = $('sAcc'); b.disabled = true;
    try {
      const r = await importAccount(am);
      resetQueue(); settings();
      toast(`Learned from ${r.subs} subscriptions and ${r.likes} liked videos`);
    } catch (err) { am(err.message); b.disabled = false; }
  };
  $('sHist').onclick = () => $('sFile').click();
  $('sFile').onchange = async () => {
    const f = $('sFile').files; if (!f.length) return; const m = $('sHistMsg');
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
