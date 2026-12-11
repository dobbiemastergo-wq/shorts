// Everything the app remembers, saved in this browser (and synced, see sync.js).
import Algo from '../engine/algo.js';

export const SKEY = 'shortsfeed.v1';
export const CHIPS = ['gaming', 'minecraft', 'football', 'basketball', 'comedy skits', 'memes', 'cooking', 'street food', 'cars', 'fitness',
  'anime', 'music', 'dance', 'science', 'tech', 'animals', 'cats', 'dogs', 'satisfying', 'art', 'fashion', 'travel', 'fails', 'pranks',
  'movies', 'edits', 'asmr', 'life hacks', 'history', 'space'];

const defaultSettings = () => ({ autoNext: false, why: true, safe: 'moderate', lang: 'auto', adv: 0.5, clean: true, breakMin: 0, saver: false, langOnly: true });
const defaults = () => ({
  key: '', w: {}, ch: {}, blocked: {}, seen: [], tok: {}, q: {}, quota: { day: '', used: 0 }, sound: false, seeds: [], cats: {},
  likes: [], saved: [], watched: [], subs: {}, subSeen: 0, stats: { day: '', count: 0, secs: 0, total: 0, totalSecs: 0 }, set: defaultSettings(),
});

/** The one state object. Never reassigned, so every module can import it directly. */
export const S = defaults();
export const hooks = { changed: null };   // set by sync.js

function normalize() {
  const d = defaults();
  for (const k in d) if (S[k] == null) S[k] = d[k];
  S.set = { ...defaultSettings(), ...S.set };
  S.stats = { ...d.stats, ...S.stats };
  Algo.init(S);
  if (!S.v2) { for (const k in S.w) S.w[k] = Math.max(-6, Math.min(6, S.w[k] * 0.5)); S.v2 = 1; }
  // older history imports made every interest almost equally strong: sharpen once, and learn which words belong to which interest
  if (S.histImported && !(S.mig >= 1)) {
    Algo.sharpen(S);
    Algo.buildContext(S, [...S.watched, ...S.likes].map(x => Algo.terms({ title: x.title })));
    S.mig = 1; S.tok = {};
    try { localStorage.removeItem('shortsfeed.pool'); } catch (e) { /* ignore */ }
  }
  // skips used to blame a whole topic for one creator: give topics you clearly watch their pull back, once
  if (!(S.mig >= 3)) {
    const fixed = Algo.repair(S, [...S.watched.filter(x => (x.pct || 0) >= 60), ...S.likes, ...(S.ytLikes || []), ...(S.saved || [])]);
    if (fixed.length) console.info('Drift: restored topics', fixed.join(', '));
    S.mig = 3;
  }
  applyTuning();
}
try { Object.assign(S, JSON.parse(localStorage.getItem(SKEY) || '{}')); } catch (e) { /* start fresh */ }
normalize();

/** Swap in a whole state (restore from backup, reset, first sync). */
export function replaceState(o) {
  for (const k of Object.keys(S)) delete S[k];
  Object.assign(S, defaults(), o);
  normalize();
}

export function save(quiet) {
  if (!quiet) { S.updated = Date.now(); hooks.changed && hooks.changed(); }
  S.seen = S.seen.slice(-4000);
  try { localStorage.setItem(SKEY, JSON.stringify(S)); }
  catch (e) {
    // storage full: drop the bulkiest, least important history and try once more
    try { localStorage.removeItem('shortsfeed.pool'); S.seen = S.seen.slice(-1500); S.watched = S.watched.slice(0, 100); localStorage.setItem(SKEY, JSON.stringify(S)); }
    catch (e2) { console.warn('Could not save: storage is full or blocked', e2); }
  }
}

/** Local date as YYYY-MM-DD (sorts correctly as text). */
export const dayKey = (t = new Date()) => { const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
export const today = () => { const d = new Date(); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); };
// YouTube's daily quota resets at midnight Pacific time, not local midnight
export const quotaDay = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
export function spend(n) { if (S.quota.day !== quotaDay()) S.quota = { day: quotaDay(), used: 0 }; S.quota.used += n; save(true); }
export const quotaUsed = () => (S.quota.day === quotaDay() ? S.quota.used : 0);
export const quotaOut = () => S.quota.out === quotaDay();
/** Hours until the quota resets (midnight Pacific). */
export function hoursToReset() {
  const pt = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }));
  return Math.max(1, Math.ceil(24 - pt.getHours() - pt.getMinutes() / 60));
}

/** "Adventurousness" setting: 0 = stick to what you like, 1 = explore a lot. */
export function applyTuning() {
  const a = Math.max(0, Math.min(1, S.set.adv ?? 0.5));
  Object.assign(Algo.P, { exP: 0.04 + 0.12 * a, beta: 0.2 + 0.4 * a, xFloor: 0.05 + 0.14 * a, exPB: 0.2 + 0.2 * a });
}

/** Forget what the feed learned (interests, model, search sources) but keep likes, saved, history, subscriptions,
    hidden channels, stats and settings. Then rebuild a light starting point from the Shorts you liked. */
export function resetInterests() {
  for (const k of ['w', 'ch', 'cats', 'q', 'tok', 'sb', 'ctx', 'chf', 'disc', 'dx', 'bseed']) S[k] = {};
  S.seeds = []; S.boot = 0; delete S.m; delete S.n; S.histImported = 0;
  Algo.init(S);
  const df = {};
  for (const v of S.likes.slice(0, 200)) for (const t of Algo.terms(v)) df[t] = (df[t] || 0) + 1;
  for (const [t, n] of Object.entries(df).filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 40)) S.w[t] = Math.min(3, 0.8 + 0.4 * n);
  for (const v of S.likes.slice(0, 200)) if (v.cid && !S.blocked[v.cid]) S.ch[v.cid] = Math.min(2, (S.ch[v.cid] || 0) + 0.5);
  for (const c of Object.keys(S.blocked)) { S.m.e['c:' + c] = -5; S.m.s['c:' + c] = 5; S.ch[c] = -6; }
  Algo.seedFromProfile(S, 0.3);
  save();
}

/* ----- library: likes and watch history ----- */
const slim = v => ({ id: v.id, title: v.title, ch: v.ch, cid: v.cid, dur: v.dur || 0 });
export const isLiked = id => S.likes.some(x => x.id === id);
export function addLike(v) { if (!isLiked(v.id)) S.likes.unshift({ ...slim(v), at: Date.now() }); S.likes = S.likes.slice(0, 1000); save(); }
export function removeLike(id) { S.likes = S.likes.filter(x => x.id !== id); save(); }
/** "Save for later" list. Returns true when the Short is now saved. */
export const isSaved = id => (S.saved || []).some(x => x.id === id);
export function toggleSaved(v) {
  if (isSaved(v.id)) { S.saved = S.saved.filter(x => x.id !== v.id); save(); return false; }
  S.saved = [{ ...slim(v), at: Date.now() }, ...(S.saved || [])].slice(0, 500); save(); return true;
}
export function addWatched(v, pct) {
  S.watched = [{ ...slim(v), at: Date.now(), pct: Math.round(Math.min(1, pct) * 100) }, ...S.watched.filter(x => x.id !== v.id)].slice(0, 300);
}
export function addStats(secs) {
  const st = S.stats;
  if (st.day !== today()) { st.day = today(); st.count = 0; st.secs = 0; }
  st.count++; st.total++; st.secs += secs; st.totalSecs += secs;
  // seconds watched per day, for the "Your week" chart (last 28 days)
  const d = st.days || (st.days = {});
  const k = dayKey(); d[k] = (d[k] || 0) + secs;
  const keys = Object.keys(d).sort(); while (keys.length > 28) delete d[keys.shift()];
}
