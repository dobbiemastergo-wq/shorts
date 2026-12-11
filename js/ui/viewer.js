// The Shorts viewer: showing a Short, learning when you leave it, gestures, keyboard and actions.
import { S, save, isLiked, addLike, removeLike, quotaOut } from '../core/store.js';
import Algo from '../engine/algo.js';
import { feed, at, learn, peek, hist, whyText, queueNext, refill, stuckReason, dropChannel } from '../core/feed.js';
import * as player from './player.js';
import { $, ICON, toast, thumb, ytUrl, compact, ago, esc } from './dom.js';
import * as subs from '../core/subs.js';
import { searchCooling } from '../core/youtube.js';
let retryT = 0;
import { details } from '../core/youtube.js';
import { app } from './app.js';

let cur = null, shownAt = 0, fails = 0, busy = false, progT = 0, moving = false;
const card = $('card'), stage = $('stage'), strip = $('strip'), infoEl = $('info');

/* ----- the strip: current Short in the middle, previous above, next below; it follows your finger ----- */
const EASE = 'cubic-bezier(.22,.8,.24,1)';
function setDy(px, ms) {
  for (const el of [strip, infoEl]) {
    el.style.transition = ms ? `transform ${ms}ms ${EASE}` : 'none';
    el.style.transform = px ? `translate3d(0,${px}px,0)` : '';
  }
}
function fillPeeks() {
  const n = hist[feed.idx + 1] || peek(), p = hist[feed.idx - 1];
  $('peekNext').style.backgroundImage = n ? `url("${thumb(n.id)}")` : '';
  $('peekPrev').style.backgroundImage = p ? `url("${thumb(p.id)}")` : '';
}
/** Slide to the next (dir 1) or previous (dir -1) Short, continuing from where a drag left off. */
async function go(dir, fromPx = 0) {
  const i = feed.idx + dir;
  if (moving) return;
  if (busy || i < 0) { setDy(0, 220); return; }
  moving = true;
  fillPeeks();
  const h = stage.clientHeight;
  const ms = Math.round(Math.max(140, 300 * (1 - Math.abs(fromPx) / h)));
  setDy(-dir * h, ms);
  await new Promise(r => setTimeout(r, ms));
  moving = false;
  await show(i, true);
}

const panelOpen = () => ['drawer', 'steerModal', 'keysModal', 'breakModal', 'moreModal', 'onb'].some(id => !$(id).hidden)
  || ((!$('cdrawer').hidden || !$('chdrawer').hidden) && !matchMedia('(min-width: 900px)').matches);

function status(t) { const el = $('status'); el.textContent = t || ''; el.hidden = !t; }
function setPaused(p) { app.paused = p; $('paused').hidden = !p; p ? player.pause() : player.resume(); }

function leave() {
  if (!cur) return;
  player.stopTracking();
  if (cur.failed) return;                           // it never played: nothing to learn
  const { played, loops } = player.watched();
  const d = player.duration() || cur.dur || 30;
  learn(cur, { played, dur: d, loops, liked: !!cur.liked, nope: !!cur.nope, saved: !!cur.saved, shared: !!cur.shared, subbed: !!cur.subbed, engaged: !!cur.engaged, dwell: (Date.now() - shownAt) / 1000, repeat: !!cur.rated });
}

/** Show the Short at position i of this session. */
export async function show(i, slid) {
  if (i < 0 || busy) { if (slid) setDy(0, 220); return; }
  busy = true;
  try {
    leave();
    let v = hist[i];
    if (!v) { status('Finding Shorts for you…'); v = await at(i); }
    if (!v) {
      setDy(0, 220); status(stuckReason());
      // when YouTube paused searches, try again by itself once the pause is over
      const cool = searchCooling();
      clearTimeout(retryT); if (cool) retryT = setTimeout(() => { if (!hist[i]) show(i); }, (cool + 1) * 1000);
      return;
    }
    status('');
    feed.idx = i; cur = v; shownAt = Date.now();
    setPaused(false);
    // cover with the thumbnail until the video actually moves (same image the slide ended on, so no jump)
    const cover = $('cover'); cover.style.backgroundImage = `url("${thumb(v.id)}")`;
    cover.classList.remove('off');            // hidden again the moment playback starts
    render();
    setDy(0, 0);
    if (!slid) { infoEl.classList.remove('fadein'); infoEl.offsetWidth; infoEl.classList.add('fadein'); }
    if (!$('cdrawer').hidden) app.openComments(v);
    player.play(v.id);
    const myId = v.id, t0 = Date.now();
    clearInterval(progT);
    progT = setInterval(() => {
      const t = player.time(), d = player.duration();
      if (cur && cur.id === myId && (t > 0.15 || Date.now() - t0 > 3000)) cover.classList.add('off');
      if (d > 0) $('pfill').style.transform = `scaleX(${Math.min(1, t / d)})`;
    }, 120);
    // preload the next one (and the thumbnails either side, for the slide)
    setTimeout(() => {
      if (cur !== v) return;
      const n = hist[i + 1] || peek();
      if (n) { player.cue(n.id); new Image().src = thumb(n.id); }
      fillPeeks();
    }, 250);
    refill();
  } finally { busy = false; }
}

function render() {
  const v = cur;
  $('chan').textContent = v.ch ? '@' + v.ch.replace(/^@/, '') : '';
  $('age').textContent = v.pub ? ago(v.pub) : '';
  const sub = subs.isSub(v.cid);
  $('bSub').hidden = !v.cid; $('bSub').classList.toggle('on', sub); $('bSub').textContent = sub ? 'Subscribed' : 'Subscribe';
  $('comN').textContent = v.comments != null ? compact(v.comments) : 'Comments';
  $('title').innerHTML = tagify(v.title || '');
  $('title').classList.remove('open');
  $('desc').innerHTML = v.desc ? tagify(v.desc) : ''; $('desc').hidden = true;
  $('why').textContent = S.set.why ? whyText(v) : '';
  $('why').hidden = !S.set.why;
  v.liked = v.liked || isLiked(v.id);
  $('bLike').classList.toggle('on', !!v.liked); $('bLike').setAttribute('aria-pressed', !!v.liked);
  $('likeN').textContent = v.likes != null ? compact(v.likes + (v.liked ? 1 : 0)) : 'Like';
  $('pfill').style.transform = 'scaleX(0)';
  renderSound();
  hydrate(v);
}
// Shorts played from Liked/History only keep a title: fetch the rest (likes, upload date, description) for 1 quota unit
function hydrate(v) {
  if (v.likes != null || v._hyd || quotaOut() || !navigator.onLine) return;
  v._hyd = true;
  details([v.id], 'lib').then(([d]) => {
    if (!d) return;
    const { src, why, ...rest } = d; Object.assign(v, rest);
    if (cur === v) render();
  }).catch(() => {});
}
// Browsers only allow sound after you've touched the page once: until then, say so instead of pretending it's on
let unlocked = false;
const unlock = () => { if (unlocked) return; unlocked = true; $('soundHint').hidden = true; player.enableSound(); };
window.addEventListener('pointerdown', unlock, { capture: true });
window.addEventListener('keydown', unlock, { capture: true });
$('soundHint').onclick = () => { unlock(); if (!S.sound) toggleSound(); };
function renderSound() {
  $('soundHint').hidden = unlocked || !S.sound;
  $('bSound').querySelector('span').innerHTML = S.sound ? ICON.soundOn : ICON.soundOff;
  $('soundTxt').textContent = S.sound ? 'Sound on' : 'Muted';
}

// hashtags become buttons that steer your feed
const tagify = s => esc(s).replace(/(^|\s)#([\p{L}\p{N}_]{2,40})/gu, '$1<button class="tag" data-tag="$2">#$2</button>');
function toggleDesc(force) {
  const open = force ?? !$('title').classList.contains('open');
  $('title').classList.toggle('open', open);
  $('desc').hidden = !open || !$('desc').innerHTML;
}
app.showDesc = () => toggleDesc(true);
app.rerender = () => cur && render();

export const next = () => go(1);
export const prev = () => go(-1);

/* ----- actions ----- */
function popHeart() { const h = $('heart'); h.classList.remove('pop'); h.offsetWidth; h.classList.add('pop'); }
export function like(force) {
  if (!cur) return;
  const on = force ?? !cur.liked;
  cur.liked = on;
  on ? addLike(cur) : removeLike(cur.id);
  if (on) popHeart();
  render();
}
/** Not interested in this one Short: learned as a strong "no" for its topics and channel, nothing blocked. */
export function nope() {
  if (!cur) return;
  const v = cur;
  v.nope = true;
  toast('Got it, fewer Shorts like this', { label: 'Hide channel', run: () => blockChannel(v) });
  next();
}
/** Never recommend this channel again (undo available). */
export function blockChannel(v = cur) {
  if (!v || !v.cid) return;
  const cid = v.cid, snap = { e: S.m.e['c:' + cid], s: S.m.s['c:' + cid], ch: S.ch[cid] };
  S.blocked[cid] = 1; Algo.block(S, cid); save(); dropChannel(cid);
  if (subs.isSub(cid)) subs.unsubscribe(cid);
  toast('You won’t see ' + (v.ch || 'this channel') + ' again', { label: 'Undo', run: () => {
    delete S.blocked[cid]; S.m.e['c:' + cid] = snap.e ?? 0; S.m.s['c:' + cid] = snap.s ?? 0; S.ch[cid] = snap.ch ?? 0; save();
    toast('Undone');
  } });
  if (v === cur) { v.nope = true; next(); }
}
app.notInterested = () => nope();
app.blockChannel = () => blockChannel();
export async function share() {
  if (!cur) return;
  const url = ytUrl(cur.id);
  cur.shared = true;
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) { await navigator.share({ title: cur.title, url }); return; }
    await navigator.clipboard.writeText(url); toast('Link copied');
  } catch (e) { if (e && e.name !== 'AbortError') toast(url); }
}
export function toggleSub() {
  if (!cur || !cur.cid) return;
  const v = cur;
  if (subs.isSub(v.cid)) {
    subs.unsubscribe(v.cid);
    toast('Unsubscribed from ' + v.ch, { label: 'Undo', run: () => { subs.subscribe(v); render(); app.refreshChrome(); } });
  } else {
    subs.subscribe(v); v.subbed = true;
    toast('Subscribed to ' + v.ch);
    subs.refresh(1).then(() => app.refreshChrome());
  }
  render(); app.refreshChrome();
}
export const current = () => cur;
export function toggleSound() { S.sound = !S.sound; save(); player.sound(); renderSound(); }
app.toggleSound = toggleSound;
export function playItem(item, fromSubs) { const i = queueNext(item, fromSubs); show(i); }
/** Play a list next, in order (e.g. all new Shorts from your subscriptions). */
export function playList(list, src = 'sub') { if (!list.length) return; for (const x of [...list].reverse()) queueNext(x, src); show(feed.idx + 1); }
app.playItem = playItem; app.playList = playList;
export function togglePause() { if (cur) setPaused(!app.paused); }
export function pauseForPanel(p) { if (!cur) return; if (p) { if (!app.paused) { setPaused(true); $('paused').hidden = true; app.pausedByPanel = true; } } else if (app.pausedByPanel) { app.pausedByPanel = false; setPaused(false); } }

/* ----- pause while the tab is hidden or the phone is locked (and don't count that time as watching) ----- */
let hidPaused = false;
document.addEventListener('visibilitychange', () => {
  if (!cur) return;
  if (document.hidden) { if (!app.paused) { hidPaused = true; setPaused(true); $('paused').hidden = true; } }
  else if (hidPaused) { hidPaused = false; setPaused(false); }
});

/* ----- player events ----- */
export function onPlaying() { fails = 0; $('cover').classList.add('off'); }
export function onEnded() { next(); }
export function onError(code) {
  fails++;
  if (cur) cur.failed = true;
  if (fails >= 4) {
    status(location.protocol === 'file:'
      ? 'YouTube blocks videos in a page opened as a file. Open the hosted site instead.'
      : `YouTube refused ${fails} Shorts in a row (error ${code}). Embeds may be blocked on this network. Swipe to try again.`);
    fails = 0; return;
  }
  toast('That one can’t play here, skipping');
  setTimeout(next, 300);
}

/* ----- gestures: swipe, tap, double tap, hold for 2x ----- */
const touch = $('touch');
let g = null, lastTap = 0, tapT = 0;
touch.addEventListener('pointerdown', e => {
  if (e.button > 0) return;
  touch.setPointerCapture(e.pointerId);
  g = { x: e.clientX, y: e.clientY, t: Date.now(), moved: false, hold: false, axis: '' };
  g.timer = setTimeout(() => { if (g && !g.moved) { g.hold = true; player.setRate(2); $('speed').hidden = false; } }, 420);
});
touch.addEventListener('pointermove', e => {
  if (!g) return;
  const dy = e.clientY - g.y, dx = e.clientX - g.x;
  if (Math.abs(dy) > 10 || Math.abs(dx) > 10) { g.moved = true; clearTimeout(g.timer); if (!g.axis) g.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'; }
  if (g.moved && !g.hold && !moving && g.axis === 'y') {
    if (!g.peeked) { fillPeeks(); g.peeked = true; }
    const edge = dy > 0 && feed.idx <= 0;            // nothing above the first Short: resist
    setDy(edge ? dy * 0.25 : dy, 0);
  }
});
const endGesture = e => {
  if (!g) return;
  clearTimeout(g.timer);
  const dy = e.clientY - g.y, dx = e.clientX - g.x, dt = Date.now() - g.t, held = g.hold, moved = g.moved, axis = g.axis;
  const flick = dt < 300 && Math.abs(dy) > 30, far = Math.abs(dy) > stage.clientHeight * 0.2;
  g = null;
  player.sound();                                   // unlock sound inside a user gesture
  if (held) { player.setRate(player.baseRate()); $('speed').hidden = true; return; }
  if (moved && axis === 'x') { if (dx < -70 && cur) app.openChannel(cur); return; }   // swipe left: the channel
  if (moved && (far || flick) && !(dy > 0 && feed.idx <= 0)) { go(dy < 0 ? 1 : -1, dy); return; }
  if (moved) { setDy(0, 220); return; }
  if (e.type === 'pointercancel') return;
  const now = Date.now();
  if (now - lastTap < 300) { clearTimeout(tapT); lastTap = 0; if (cur && !cur.liked) like(true); else popHeart(); return; }
  lastTap = now; tapT = setTimeout(togglePause, 260);
};
touch.addEventListener('pointerup', endGesture);
touch.addEventListener('pointercancel', endGesture);
touch.addEventListener('contextmenu', e => e.preventDefault());

let wheelLock = 0;
$('card').parentElement.addEventListener('wheel', e => {
  if (panelOpen() || Date.now() < wheelLock || Math.abs(e.deltaY) < 25) return;
  wheelLock = Date.now() + 550; e.deltaY > 0 ? next() : prev();
}, { passive: true });

/* ----- progress bar: tap or drag to seek ----- */
const prog = $('progress');
let seeking = false;
const seekTo = e => { const r = prog.getBoundingClientRect(), d = player.duration(); if (d) player.seek(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * d); };
prog.addEventListener('pointerdown', e => { e.stopPropagation(); seeking = true; prog.setPointerCapture(e.pointerId); prog.classList.add('drag'); seekTo(e); });
prog.addEventListener('pointermove', e => { if (seeking) seekTo(e); });
const endSeek = () => { seeking = false; prog.classList.remove('drag'); };
prog.addEventListener('pointerup', endSeek);
prog.addEventListener('pointercancel', endSeek);

/* ----- buttons ----- */
$('bLike').onclick = () => like();
$('bNope').onclick = nope;
$('bShare').onclick = share;
$('bSub').onclick = toggleSub;
$('bCom').onclick = () => cur && app.comments(cur);
$('bSound').onclick = toggleSound;
$('bPrev').onclick = prev;
$('bNext').onclick = next;
$('bMore').onclick = () => cur && app.openMore(cur);
infoEl.addEventListener('click', e => {
  const tag = e.target.closest('.tag');
  if (tag) { e.stopPropagation(); app.steerTo(tag.dataset.tag); return; }
  if (e.target.closest('#title')) toggleDesc();
});
$('chan').onclick = () => cur && app.openChannel(cur);

/* ----- keyboard ----- */
let shiftHeld = false;
window.addEventListener('keydown', e => {
  // Esc closes whatever is open, even while typing in a box
  if (e.key === 'Escape') { if (e.target.blur) e.target.blur(); app.close(); app.closeComments(); return; }
  if (e.target.closest('input,textarea,select') || e.metaKey || e.ctrlKey || e.altKey) return;
  if (panelOpen() || !cur) return;
  const k = e.key.toLowerCase();
  if (k === 'arrowdown' || k === 'j') { e.preventDefault(); next(); }
  else if (k === 'arrowup' || k === 'k') { e.preventDefault(); prev(); }
  else if (k === ' ') { e.preventDefault(); togglePause(); }
  else if (k === 'arrowleft') player.seek(Math.max(0, player.time() - 5));
  else if (k === 'arrowright') player.seek(player.time() + 5);
  else if (k === 'l') like();
  else if (k === 'n') nope();
  else if (k === 'c') app.comments(cur);
  else if (k === 'u') toggleSub();
  else if (k === 'f') app.fullscreen();
  else if (k === 'v') app.toggleSave(cur);
  else if (k === 'o') app.openChannel(cur);
  else if (k === '.') app.openMore(cur);
  else if (k === '-' || k === '=' || k === '+') { const v = Math.max(0, Math.min(100, (S.vol ?? 100) + (k === '-' ? -10 : 10))); player.setVolume(v); if (v > 0 && !S.sound) toggleSound(); toast('Volume ' + v + '%'); save(true); }
  else if (/^[0-9]$/.test(k)) { const d = player.duration(); if (d) player.seek(d * +k / 10); }
  else if (k === 'm') toggleSound();
  else if (k === 's') share();
  else if (k === '/') { e.preventDefault(); app.steer(); }
  else if (k === '?') $('keysModal').hidden = false;
  else if (k === 'shift' && !shiftHeld) { shiftHeld = true; player.setRate(2); $('speed').hidden = false; }
});
window.addEventListener('keyup', e => { if (e.key === 'Shift' && shiftHeld) { shiftHeld = false; player.setRate(player.baseRate()); $('speed').hidden = true; } });
