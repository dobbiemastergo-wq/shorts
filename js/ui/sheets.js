// The "More" menu for the current Short (speed, volume, captions, not interested…) and channel pages.
import { S, save, isSaved, toggleSaved } from '../core/store.js';
import Algo from '../engine/algo.js';
import { channelInfo, channelShorts } from '../core/youtube.js';
import { resetQueue, sess } from '../core/feed.js';
import * as subs from '../core/subs.js';
import * as player from './player.js';
import { $, esc, thumb, ytUrl, compact, ago, toast, ICON } from './dom.js';
import { app } from './app.js';

/* ----- More menu ----- */
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
export function openMore(v) {
  if (!v) return;
  const box = $('moreBox');
  // the words of this Short your taste weighs most (so "show less" hits what actually brought it here)
  const topics = [...new Set([...(v.why || []), ...(v.t || [])])].filter(t => !t.includes(' ') && t.length > 3 && t !== 'shorts')
    .sort((a, b) => (S.w[b] || 0) - (S.w[a] || 0)).slice(0, 4);
  box.innerHTML = `
    <div class="mhead"><img src="${esc(thumb(v.id))}" alt=""><div><b>${esc(v.title)}</b><small>${esc(v.ch || '')}</small></div>
      <button class="iconbtn" data-close aria-label="Close">${ICON.close}</button></div>
    <div class="mrow speed"><span>${ICON.speed}Speed</span><div class="seg">${SPEEDS.map(r => `<button data-rate="${r}" class="${player.baseRate() === r ? 'on' : ''}">${r === 1 ? '1×' : r + '×'}</button>`).join('')}</div></div>
    <div class="mrow"><span>${ICON.volume}Volume</span><input type="range" id="mVol" min="0" max="100" step="5" value="${S.vol ?? 100}" aria-label="Volume"></div>
    <button class="mitem" id="mSave">${ICON.bookmark}<span>Save for later</span><i class="state">${isSaved(v.id) ? 'Saved' : ''}</i></button>
    <button class="mitem" id="mCC">${ICON.cc}<span>Captions</span><i class="state">${S.set.cc ? 'On' : 'Off'}</i></button>
    ${v.desc || /#/.test(v.title || '') ? `<button class="mitem" id="mDesc">${ICON.info}<span>Description and hashtags</span></button>` : ''}
    <button class="mitem" id="mChan">${ICON.user}<span>Go to channel</span></button>
    <button class="mitem" id="mLink">${ICON.link}<span>Copy link</span></button>
    ${document.fullscreenEnabled ? `<button class="mitem" id="mFull">${ICON.full}<span>${document.fullscreenElement ? 'Exit full screen' : 'Full screen'}</span></button>` : ''}
    <a class="mitem" href="${esc(ytUrl(v.id))}" target="_blank" rel="noopener">${ICON.yt}<span>Open on YouTube</span></a>
    <div class="msep"></div>
    ${topics.length ? `<div class="mrow wrap"><span>${ICON.nope}Show less of</span><div class="chips">${topics.map(t => `<button class="chip" data-less="${esc(t)}">${esc(t)}</button>`).join('')}</div></div>` : ''}
    <button class="mitem" id="mNope">${ICON.nope}<span>Not interested in this Short</span></button>
    <button class="mitem danger" id="mBlock">${ICON.block}<span>Don’t recommend ${esc(v.ch || 'this channel')}</span></button>`;
  $('moreModal').hidden = false;
  const close = () => { $('moreModal').hidden = true; };
  box.querySelectorAll('[data-close]').forEach(b => b.onclick = close);
  box.querySelectorAll('[data-rate]').forEach(b => b.onclick = () => {
    player.setBase(+b.dataset.rate);
    box.querySelectorAll('[data-rate]').forEach(x => x.classList.toggle('on', x === b));
  });
  $('mVol').oninput = e => { player.setVolume(+e.target.value); if (+e.target.value > 0 && !S.sound) app.toggleSound(); save(true); };
  $('mCC').onclick = () => {
    S.set.cc = !S.set.cc; save(); player.setCaptions(S.set.cc);
    $('mCC').querySelector('.state').textContent = S.set.cc ? 'On' : 'Off';
    toast(S.set.cc ? 'Captions on, when the Short has them' : 'Captions off');
  };
  if ($('mDesc')) $('mDesc').onclick = () => { close(); app.showDesc(); };
  $('mChan').onclick = () => { close(); openChannel(v); };
  $('mLink').onclick = async () => { try { await navigator.clipboard.writeText(ytUrl(v.id)); toast('Link copied'); } catch (e) { toast(ytUrl(v.id)); } close(); };
  box.querySelectorAll('[data-less]').forEach(b => b.onclick = () => {
    Algo.dropTopic(S, b.dataset.less); save(); resetQueue();
    b.disabled = true; b.classList.add('on'); toast('You’ll see less ' + b.dataset.less);
  });
  $('mSave').onclick = () => { toggleSave(v); $('mSave').querySelector('.state').textContent = isSaved(v.id) ? 'Saved' : ''; };
  if ($('mFull')) $('mFull').onclick = () => { close(); fullscreen(); };
  $('mNope').onclick = () => { close(); app.notInterested(); };
  $('mBlock').onclick = () => { close(); app.blockChannel(); };
}

/* ----- Channel page ----- */
const chCache = new Map();
let openCid = null;
const chdrawer = $('chdrawer');
export async function openChannel(v) {
  const cid = v && v.cid; if (!cid) return;
  app.closeComments();
  openCid = cid;
  chdrawer.hidden = false; requestAnimationFrame(() => chdrawer.classList.add('show')); document.body.classList.add('cmt');
  $('chTitle').textContent = v.ch || 'Channel';
  // visiting a channel is a (mild) sign of interest
  sess.c[cid] = (sess.c[cid] || 0) + 1; S.ch[cid] = Math.min(6, (S.ch[cid] || 0) + 0.3);
  const body = $('chbody');
  let c = chCache.get(cid);
  if (!c) {
    body.innerHTML = '<p class="phint">Loading channel…</p>';
    try { const [info, items] = await Promise.all([channelInfo(cid), channelShorts(cid)]); c = { info, items }; chCache.set(cid, c); }
    catch (e) { body.innerHTML = `<p class="phint">Couldn’t load this channel: ${esc(e.message)}</p>`; return; }
  }
  if (openCid !== cid) return;
  const info = c.info || { name: v.ch, subs: null, videos: 0, img: '', handle: '', desc: '' }, items = c.items;
  const draw = () => {
    const sub = subs.isSub(cid);
    body.innerHTML = `
      <div class="chhead">${info.img ? `<img class="avatar" alt="" referrerpolicy="no-referrer" src="${esc(info.img)}">` : `<span class="avatar">${ICON.user}</span>`}
        <div><b>${esc(info.name)}</b><small>${[info.handle, info.subs != null ? compact(info.subs) + ' subscribers' : '', info.videos ? compact(info.videos) + ' videos' : ''].filter(Boolean).map(esc).join(' · ')}</small></div></div>
      ${info.desc ? `<p class="phint chdesc">${esc(info.desc)}</p>` : ''}
      <div class="row"><button class="btn ${sub ? '' : 'primary'}" id="chSub">${sub ? ICON.check + 'Subscribed' : 'Subscribe'}</button>
        ${items.length ? `<button class="btn" id="chPlay">${ICON.play}Play all</button>` : ''}</div>
      ${items.length ? `<div class="grid">${items.map(x => `<button class="tile" data-id="${esc(x.id)}"><img loading="lazy" alt="" src="${esc(thumb(x.id))}">
        <span class="tt">${esc(x.title)}</span><span class="tc">${compact(x.views)} views · ${ago(x.pub)}</span></button>`).join('')}</div>`
        : '<p class="phint">No Shorts found on this channel.</p>'}`;
    const cd = body.querySelector('.chdesc'); if (cd) cd.onclick = () => cd.classList.toggle('open');
    $('chSub').onclick = () => {
      if (subs.isSub(cid)) subs.unsubscribe(cid); else { subs.subscribe({ cid, ch: info.name }); toast('Subscribed to ' + info.name); subs.refresh(1).then(app.refreshChrome); }
      draw(); app.refreshChrome(); app.rerender();
    };
    if ($('chPlay')) $('chPlay').onclick = () => { closeChannel(); app.playList(items, 'channel'); };
    body.querySelectorAll('.tile').forEach(b => b.onclick = () => {
      const i = items.findIndex(x => x.id === b.dataset.id); closeChannel(); app.playList(items.slice(i), 'channel');
    });
  };
  draw();
}
export function closeChannel() {
  if (chdrawer.hidden) return;
  openCid = null; chdrawer.classList.remove('show'); document.body.classList.remove('cmt');
  setTimeout(() => { if (!chdrawer.classList.contains('show')) chdrawer.hidden = true; }, 220);
}
chdrawer.querySelectorAll('[data-chclose]').forEach(b => b.onclick = closeChannel);
/* ----- save for later, full screen ----- */
export function toggleSave(v) {
  if (!v) return;
  const on = toggleSaved(v);
  v.saved = on;                                 // saving counts as loving it, like a like
  toast(on ? 'Saved for later' : 'Removed from saved', on ? { label: 'View', run: () => app.open('liked', 'saved') } : undefined);
}
export function fullscreen() {
  if (!document.fullscreenEnabled) return;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
}
app.openChannel = openChannel; app.closeChannel = closeChannel; app.openMore = openMore;
app.toggleSave = toggleSave; app.fullscreen = fullscreen;
