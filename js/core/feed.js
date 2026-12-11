// The feed: a pool of candidate Shorts, what you have seen this session, and the glue to the engine.
import Algo from '../engine/algo.js';
import { S, save, quotaUsed, quotaOut, hoursToReset, CHIPS, addWatched, addStats } from './store.js';
import { details, fetchPlan, explainError, lastApiError, lastFilter, searchCooling, searchMsg } from './youtube.js';
import { toast } from '../ui/dom.js';
import * as subs from './subs.js';
import { seeds, discoverPlan, noteFetched, noteView } from './discover.js';

export const pool = [];          // candidates, unranked
export const hist = [];          // shown this session, in order
export const sess = Algo.newSession();
export const feed = { idx: -1, steer: null };
let fetching = null, lastFetch = 0, reserved = null;

const has = id => S.seen.includes(id) || pool.some(v => v.id === id) || hist.some(v => v.id === id) || (reserved && reserved.id === id);
// refill when the queue runs low, or when it is mid-sized but all from one or two sources
const needMore = () => pool.length < 25 || (pool.length < 60 && new Set(pool.map(v => v.srcKey)).size < 3);

let lastErr = 0;
function errorToast(e) {
  if (e && e.message === 'searchCooling') return;
  console.warn(e);
  if (Date.now() - lastErr < 60000) return;          // one message a minute is plenty
  lastErr = Date.now();
  if (/quota|dailyLimit/i.test(e.message)) toast(`Today’s YouTube quota is used up. It resets in about ${hoursToReset()} h`);
  else if (/offline/.test(e.message)) toast('You’re offline. Shorts already loaded still play');
  else if (explainError(e)) toast('API key problem. See the message on the video');
  else if (/key/i.test(e.message)) toast('API key problem: ' + e.message);
  else toast('Network hiccup, trying again soon');
}
/** Why the feed can't load more right now, in words (or '' if it can). */
export function stuckReason() {
  if (!S.key) return 'Add your YouTube API key in Settings to start.';
  if (quotaOut()) return `Today’s YouTube quota is used up. It resets in about ${hoursToReset()} hours. Meanwhile you can rewatch your Liked Shorts or your Subscriptions.`;
  if (!navigator.onLine) return 'You’re offline. Connect to the internet and swipe again.';
  const why = explainError(lastApiError); if (why) return why;
  const cool = searchCooling();
  if (cool > 600 && !pool.length) return `YouTube has stopped searches for your API key until its daily reset, in about ${Math.ceil(cool / 3600)} hours (it said: “${searchMsg || 'rate limit exceeded'}”). Drift looked for Shorts from channels you watch, but found none to show${fallbackChannels().length ? '' : ' (it has no channels for you yet: like a few Shorts, follow channels, or re-import your watch history in Settings)'}. Swipe to try again.`;
  if (cool && !pool.length) return `YouTube is slowing down searches for your API key right now (too many in a short time; your daily quota is fine). Searching again in about ${cool} seconds. Swipe then, or follow a few channels so Drift has other places to get Shorts from.`;
  if (lastCrash) return `Something went wrong in the app: “${lastCrash.message}”. Please send a screenshot of this to Claude. Swipe to try again.`;
  if (tried.length) {
    const lines = tried.slice(-4).map(d => {
      const parts = [];
      if (d.seen) parts.push(`${d.seen} already seen`);
      if (d.f) for (const [k, label] of [['lang', 'other language'], ['wide', 'not vertical'], ['long', 'too long'], ['embed', 'not embeddable']]) if (d.f[k]) parts.push(`${d.f[k]} ${label}`);
      if (d.err) return `“${d.q}”: ${d.err === 'searchCooling' ? 'search paused by YouTube' : 'failed (' + d.err + ')'}`;
      return `“${d.q}”: ${d.found} found${parts.length ? ' (' + parts.join(', ') + ')' : ''}`;
    });
    const uniq = [...new Set(lines)];
    return `Couldn’t find Shorts to show. Tried ${uniq.join('; ')}${uniq.length < lines.length ? ` (${lines.length} times)` : ''}. Swipe to try again.`;
  }
  return `Nothing came back (queue ${pool.length}, quota ${quotaUsed()}). Check your connection or API key, then swipe to try again.`;
}

const fallbackChannels = () => seeds().map(x => x[0]);
const SRC_NAME = { tr: 'trending', ch: 'a channel', rc: 'similar channels', dc: 'new channels' };
let tried = [], lastCrash = null;
async function fetchInto(p, front) {
  let r;
  try { r = p.type === 'dc' ? await discoverPlan() : await fetchPlan(p); }
  catch (e) {
    // a key / quota problem stops everything; any other failure only skips this source
    if (e instanceof TypeError || e instanceof ReferenceError || /quota|offline/i.test(e.message) || explainError(e)) throw e;
    tried.push({ q: p.q || SRC_NAME[p.type] || p.type, err: e.message }); if (tried.length > 6) tried.shift();
    return 0;
  }
  const fresh = r.ids.filter(id => !has(id));
  const d = { q: p.q || SRC_NAME[p.type] || p.type, found: r.ids.length, seen: r.ids.length - fresh.length, f: null };
  const vs = await details(fresh.slice(0, 50), r.key);
  d.f = fresh.length ? lastFilter : null;
  let n = 0;
  for (const v of vs) if (!S.blocked[v.cid] && !has(v.id)) { v.srcType = p.type; v.srcKey = r.key; if (r.via) v.via = r.via; front ? pool.unshift(v) : pool.push(v); n++; }
  if (p.type === 'dc') noteFetched(r.cid, n);
  // a source that brings nothing back counts as a miss, so the planner stops wasting quota on it
  if (!n) { const sb = S.sb[p.type] || (S.sb[p.type] = { a: 1, b: 1 }); sb.b += 1; }
  tried.push(d); if (tried.length > 6) tried.shift();
  return n;
}

/** Top up the pool. force = ignore the rate limit (used when the pool is empty or when steering). */
export function refill(force) {
  if (fetching) return fetching;
  if (quotaOut() || !navigator.onLine) {             // nothing to fetch with: still mix in followed channels' cached uploads
    for (const x of subs.recent(14)) if (!has(x.id) && !S.blocked[x.cid]) { const v = { ...x, src: 'sub', keep: true, srcType: 'ch', srcKey: 'sub:' + x.cid }; v.t = Algo.terms(v); pool.push(v); }
    return Promise.resolve();
  }
  if (!force && (!needMore() || (pool.length >= 10 && Date.now() - lastFetch < 8000))) return Promise.resolve();
  lastFetch = Date.now();
  fetching = (async () => {
    try {
      // new uploads from channels you follow go into the mix for free
      for (const x of subs.recent(7)) if (!has(x.id) && !S.blocked[x.cid]) { const v = { ...x, src: 'sub', keep: true, srcType: 'ch', srcKey: 'sub:' + x.cid }; v.t = Algo.terms(v); pool.push(v); }
      for (let tries = 0, max = searchCooling() ? 1 : pool.length < 10 || force ? 3 : 1; tries < max && (needMore() || force); tries++) {
        let p;
        if (feed.steer && (tries === 0 || Math.random() < 0.7)) p = { type: 'q', q: feed.steer.q };
        else p = Algo.plan(S, { quotaUsed: quotaUsed(), bored: Algo.bored(sess), blocked: S.blocked, chips: CHIPS, rc: true, dc: true, noSearch: searchCooling() > 0 });
        if (feed.steer && p.type === 'q' && searchCooling()) break;
        await fetchInto(p);
        force = false;
      }
      // still nothing to show: fall back to a plain search for your strongest interest
      if (pool.length < 10 && searchCooling()) {
        // searches are paused: new channels found through the ones you like, and the ones you like themselves
        const chans = fallbackChannels().filter(c => !(S.chf[c] > Date.now() - 10 * 60e3)).slice(0, 20);
        for (let k = 0, start = pool.length; k < 5 && pool.length < start + 3; k++) {
          if (k % 2 === 0 || !chans.length) await fetchInto({ type: 'dc' });
          else await fetchInto({ type: 'ch', cid: chans.splice(Math.floor(Math.random() * chans.length), 1)[0] });
        }
      } else if (!pool.length) {
        const top = Object.entries(S.w).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 5).map(x => x[0]);
        const q = top[Math.floor(Math.random() * top.length)] || S.seeds[0] || CHIPS[Math.floor(Math.random() * CHIPS.length)];
        await fetchInto({ type: 'q', q });
      }
      // last resort, so there is always something to scroll: Shorts you liked, until YouTube answers again
      if (!pool.length && (S.likes.length || (S.ytLikes || []).length)) {
        const shown = new Set(hist.map(v => v.id));
        const re = [...S.likes, ...(S.ytLikes || [])].filter(x => !shown.has(x.id)).sort(() => Math.random() - 0.5).slice(0, 8);
        for (const x of re) { const v = { ...x, src: 'replay', keep: true, rated: true, srcType: 'replay', srcKey: 'replay', tags: [] }; v.t = Algo.terms(v); pool.push(v); }
        if (re.length) toast('Replaying Shorts you liked while YouTube catches up');
      }
      if (pool.some(v => v.src !== 'replay')) tried = [];
      if (pool.length > 160) { pool.sort((a, b) => (b._s ?? 0) - (a._s ?? 0)); pool.length = 120; }
      save(true); persist();
    } catch (e) {
      if (e instanceof TypeError || e instanceof ReferenceError || e instanceof RangeError) { lastCrash = e; console.error(e); }   // a bug, not a YouTube answer
      errorToast(e);
    }
    finally { fetching = null; }
  })();
  return fetching;
}

/** Pick the next Short (or the one already picked ahead for preloading). */
export function take() {
  if (reserved) { const v = reserved; reserved = null; return v; }
  try { const v = pick(); if (v) lastCrash = null; return v; } catch (e) { lastCrash = e; console.error(e); return null; }
}
const steered = v => sess.boost && v.t.some(t => sess.boost.has(t));
function pick() {
  // while steering, most picks come from Shorts that match the topic (still ranked by your taste)
  if (feed.steer && Math.random() < 0.8) {
    const m = pool.filter(steered);
    if (m.length) { const i = Algo.rank(S, m, sess); if (i >= 0) return pool.splice(pool.indexOf(m[i]), 1)[0]; }
  }
  const i = Algo.rank(S, pool, sess);
  if (i < 0) return null;
  const v = pool.splice(i, 1)[0];
  // drop candidates that keep losing, so fresh fetches that follow your current taste take their place
  Algo.evict(pool, v, quotaUsed() / 10000);
  return v;
}
/** Pick the next Short early so the player can load it in the background. */
export function peek() {
  if (!reserved && pool.length) reserved = pick();
  return reserved;
}
export function dropReserved() { if (reserved) { pool.push(reserved); reserved = null; } }

/** Get the Short at position i of the session, picking new ones as needed. */
export async function at(i) {
  while (i >= hist.length) {
    refill();
    let v = take();
    if (!v) { await refill(true); v = take(); if (!v) return null; }
    hist.push(v); S.seen.push(v.id); Algo.note(sess, v);
  }
  return hist[i];
}

/** Learn from one finished view. Returns the engine's labels. */
export function learn(v, o) {
  const L = Algo.update(S, v, o, sess);
  noteView(v, L);
  if (!o.repeat) { addWatched(v, o.played / Math.max(1, o.dur)); addStats(o.played); }
  v.rated = true;
  save(); persist();
  if (L.skip && !(feed.steer && steered(v))) {
    // thin out the queue from the source that just missed, and re-pick the preloaded one if it is similar
    if (v.srcKey) for (let i = pool.length - 1; i >= 0; i--) if (pool[i].srcKey === v.srcKey && Math.random() < 0.4) pool.splice(i, 1);
    // keep the already-loaded next Short (instant swipe) unless it's from the very channel you just skipped
    if (reserved && reserved.cid === v.cid) dropReserved();
  }
  return L;
}

/** Steer the feed toward a topic for this session. */
export async function setSteer(q) {
  q = q.trim().toLowerCase(); if (!q) return clearSteer();
  feed.steer = { q };
  sess.boost = new Set([q, ...Algo.terms({ title: q, tags: [] })]);
  dropReserved(); hist.length = feed.idx + 1;
  if (fetching) await fetching;          // let a fetch already underway finish, then fetch the topic
  return refill(true);
}
export function clearSteer() { feed.steer = null; sess.boost = null; dropReserved(); hist.length = feed.idx + 1; }

/** More Shorts from one channel, coming up next. */
export async function moreFrom(v) {
  sess.c[v.cid] = (sess.c[v.cid] || 0) + 3;
  S.chf[v.cid] = 0; delete S.noSH[v.cid];
  try { const n = await fetchInto({ type: 'ch', cid: v.cid }, true); dropReserved(); hist.length = feed.idx + 1; return n; }
  catch (e) { errorToast(e); return 0; }
}

/** A channel was blocked: take its Shorts out of everything queued. */
export function dropChannel(cid) {
  for (let i = pool.length - 1; i >= 0; i--) if (pool[i].cid === cid) pool.splice(i, 1);
  if (reserved && reserved.cid === cid) reserved = null;
  for (let i = hist.length - 1; i > feed.idx; i--) if (hist[i].cid === cid) hist.splice(i, 1);
}

/** Play something from your library next. */
export function queueNext(item, src) {
  // src: 'sub' | 'channel' | 'search' (learned from like any Short) or nothing (your library: liked/history)
  if (src === true) src = 'sub';
  const v = src ? { ...item, src, srcType: src === 'search' ? 'q' : 'ch', srcKey: src + ':' + (src === 'search' ? (item.srcKey || '').split(':').slice(1).join(':') : item.cid), rated: false, failed: false, nope: false }
    : { ...item, tags: [], src: 'library', rated: true, srcType: 'library', srcKey: 'library' };
  v.t = Algo.terms(v);
  hist.splice(feed.idx + 1, 0, v);
  return feed.idx + 1;
}

/** After a reset, restore or sync: forget everything queued. */
export function resetQueue() { pool.length = 0; reserved = null; hist.length = Math.max(0, feed.idx + 1); }

export function whyText(v) {
  if (v.src === 'library') return 'From your library';
  if (v.src === 'sub') return 'New from a channel you subscribe to';
  if (v.src === 'channel') return 'From ' + (v.ch || 'this channel') + '’s channel';
  if (v.src === 'search') return 'From your search';
  if (feed.steer && steered(v)) return 'Steering: ' + feed.steer.q;
  if (v.explore) return 'Trying something new for you';
  if (v.why && v.why.length) return 'Because you like ' + v.why.join(', ');
  if ((S.ch[v.cid] || 0) > 1) return 'You watch ' + v.ch + ' a lot';
  if (v.srcType === 'rc') return 'Similar to channels you watch';
  if ((v.srcKey || '').startsWith('pop:')) return 'Popular with people into ' + v.srcKey.slice(4);
  return v.srcType === 'tr' ? 'Trending near you' : 'Exploring something new';
}

/* ----- survive a refresh: keep the ranked queue (this device) and the session (this tab) ----- */
const PKEY = 'shortsfeed.pool', SSKEY = 'shortsfeed.sess';
const slimV = v => ({ id: v.id, al: v.al ?? '', title: v.title, ch: v.ch, cid: v.cid, cat: v.cat, tags: (v.tags || []).slice(0, 12), views: v.views, likes: v.likes,
  comments: v.comments, pub: v.pub, dur: v.dur, desc: (v.desc || '').slice(0, 300), src: v.src, srcType: v.srcType, srcKey: v.srcKey, via: v.via, why: v.why, explore: v.explore });
export function persist() {
  try {
    const keep = [...(reserved ? [reserved] : []), ...pool].filter(v => v.src !== 'library').slice(0, 120).map(slimV);
    localStorage.setItem(PKEY, JSON.stringify({ at: Date.now(), items: keep }));
    const { boost, ...ss } = sess;
    sessionStorage.setItem(SSKEY, JSON.stringify(ss));
  } catch (e) { /* storage full or blocked */ }
}
try {
  const o = JSON.parse(localStorage.getItem(PKEY) || 'null');
  if (o && Date.now() - o.at < 2 * 864e5) for (const v of o.items) if (v.al !== undefined && !S.seen.includes(v.id) && !S.blocked[v.cid]) { v.t = Algo.terms(v); pool.push(v); }
} catch (e) { /* start with an empty queue */ }
try { const o = JSON.parse(sessionStorage.getItem(SSKEY) || 'null'); if (o) Object.assign(sess, o); } catch (e) { /* new session */ }
