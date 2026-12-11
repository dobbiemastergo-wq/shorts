// Subscriptions: channels you follow, their newest Shorts, and a "new since you last looked" count.
// The newest uploads per channel are cached on this device (not synced) and refreshed at most hourly.
import Algo from '../engine/algo.js';
import { S, save } from './store.js';
import { fetchPlan, details } from './youtube.js';

const FKEY = 'shortsfeed.follow', PER_CHANNEL = 8, HOUR = 36e5;
let cache = {};   // cid -> { at, items: [] }
try { cache = JSON.parse(localStorage.getItem(FKEY) || '{}'); } catch (e) { cache = {}; }
const saveCache = () => { try { localStorage.setItem(FKEY, JSON.stringify(cache)); } catch (e) { /* storage full */ } };

export const isSub = cid => !!(cid && S.subs[cid]);
export const subList = () => Object.entries(S.subs).map(([cid, x]) => ({ cid, ...x })).sort((a, b) => a.name.localeCompare(b.name));

export function subscribe(v) {
  if (!v.cid) return;
  S.subs[v.cid] = { name: v.ch || '', at: Date.now() };
  S.ch[v.cid] = Math.max(S.ch[v.cid] || 0, 3);
  delete S.blocked[v.cid];
  Algo.seedFromProfile(S, 0.35);
  save();
}
export function unsubscribe(cid) {
  delete S.subs[cid]; delete cache[cid]; saveCache();
  if ((S.ch[cid] || 0) > 1.5) S.ch[cid] = 1.5;
  save();
}

/** Newest Shorts from everyone you follow, newest first. */
export function items() {
  const all = [];
  for (const cid in S.subs) if (cache[cid]) all.push(...cache[cid].items);
  return all.sort((a, b) => b.pub - a.pub).slice(0, 240);
}
// new = uploaded since you last looked, and no older than 3 days before you subscribed
export const isNew = x => x.pub > Math.max(S.subSeen || 0, ((S.subs[x.cid] || {}).at || 0) - 3 * 864e5) && !S.seen.includes(x.id);
export const newCount = () => items().filter(isNew).length;
export function markSeen() { S.subSeen = Date.now(); save(true); }
/** Recent uploads from followed channels, for mixing into the main feed (no API cost). */
export const recent = days => items().filter(x => Date.now() - x.pub < days * 864e5);

let busy = null;
/** Check up to `max` channels that weren't checked in the last hour (2 quota units each). */
export function refresh(max = 12) {
  if (busy) return busy;
  busy = (async () => {
    const due = Object.keys(S.subs).filter(c => !cache[c] || Date.now() - cache[c].at > HOUR)
      .sort((a, b) => ((cache[a] || {}).at || 0) - ((cache[b] || {}).at || 0)).slice(0, max);
    let n = 0;
    for (const cid of due) {
      try {
        const r = await fetchPlan({ type: 'ch', cid });
        const vs = await details(r.ids.slice(0, PER_CHANNEL + 4), 'sub');
        cache[cid] = { at: Date.now(), items: vs.slice(0, PER_CHANNEL).map(v => ({ id: v.id, title: v.title, ch: v.ch, cid: v.cid, pub: v.pub, dur: v.dur,
          views: v.views, likes: v.likes, comments: v.comments, cat: v.cat, tags: (v.tags || []).slice(0, 12) })) };
        if (S.subs[cid] && !S.subs[cid].name && vs[0]) S.subs[cid].name = vs[0].ch;
        n++;
      } catch (e) {
        if (/quota|key/i.test(e.message)) break;
        cache[cid] = { at: Date.now(), items: (cache[cid] || {}).items || [] };
      }
    }
    for (const c in cache) if (!S.subs[c]) delete cache[c];
    saveCache();
    return n;
  })().finally(() => { busy = null; });
  return busy;
}

/** subscriptions.csv from Google Takeout: "Channel Id,Channel Url,Channel Title". Returns how many were added. */
export function importCsv(text) {
  let n = 0;
  for (const line of text.split(/\r?\n/).slice(1)) {
    const m = /^(UC[\w-]{22}),[^,]*,(.*)$/.exec(line.trim());
    if (!m) continue;
    if (!S.subs[m[1]]) { S.subs[m[1]] = { name: m[2].replace(/^"|"$/g, '').replace(/""/g, '"'), at: Date.now() }; n++; }
    S.ch[m[1]] = Math.max(S.ch[m[1]] || 0, 2);
  }
  if (n) { Algo.seedFromProfile(S, 0.35); save(); }
  return n;
}
